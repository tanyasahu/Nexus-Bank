"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatINR, newIdempotencyKey, parseRupeesToPaise } from "@/lib/money";
import { products, type ApplicationSummary, type EmploymentType, type LoanProduct, type LoanProductCode } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AccountPicker, ErrorText, Stepper, SummaryRows, accountTypeLabel, errorMessage } from "@/components/payments/shared";
import { LoansHeader, ScoreLabel } from "@/components/products/loans-nav";
import { EMPLOYMENT_OPTIONS, LoadState, TonePill, applicationStatusText, lakhCrore, pct, useLoad } from "@/components/products/ui";

const STEPS = ["Product", "Amount & tenure", "Details", "Review", "Submitted"];

export default function ApplyLoanPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <ApplyWizard />
    </Suspense>
  );
}

/** Display-only estimate of the processing fee from the product's fee rule; the server fixes the real one at submission. */
function feeFor(p: LoanProduct, amountPaise: number): number {
  if (p.processingFee.kind === "FLAT") return p.processingFee.amountPaise ?? 0;
  if (p.processingFee.kind === "PERCENT") return Math.floor((amountPaise * (p.processingFee.bps ?? 0) + 5000) / 10000);
  return 0;
}

function ApplyWizard() {
  const params = useSearchParams();
  const { overview, comfort } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const { data: catalogue, error, loading, reload } = useLoad(() => products.loans.products(), []);
  const initialCode = params.get("product") as LoanProductCode | null;
  const [code, setCode] = useState<LoanProductCode | null>(initialCode);
  const [step, setStep] = useState(initialCode ? 1 : 0);
  const [amountText, setAmountText] = useState(params.get("amount") ?? "");
  const [tenureText, setTenureText] = useState(params.get("tenure") ?? "");
  const [purpose, setPurpose] = useState("");
  const [employment, setEmployment] = useState<EmploymentType | null>(null);
  const [incomeText, setIncomeText] = useState("");
  const [accountId, setAccountId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [consent, setConsent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [liveEmi, setLiveEmi] = useState<number | null>(null);
  const [offer, setOffer] = useState<{ rateBps: number; emiPaise: number; score: number; maxEligiblePaise: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<ApplicationSummary | null>(null);
  const keyRef = useRef<string | null>(null);

  const product = catalogue?.find((p) => p.code === code) ?? null;
  const amountPaise = parseRupeesToPaise(amountText);
  const tenure = /^\d+$/.test(tenureText) ? Number(tenureText) : null;
  const income = parseRupeesToPaise(incomeText);
  const account = accounts.find((a) => a.id === accountId);

  const amountProblem = (): string | null => {
    if (!product) return "Choose a loan.";
    if (!amountPaise || amountPaise % 100 !== 0) return "Enter the amount in whole rupees.";
    if (amountPaise < product.minAmountPaise || amountPaise > product.maxAmountPaise)
      return `Choose an amount from ${formatINR(product.minAmountPaise, { whole: true })} to ${formatINR(product.maxAmountPaise, { whole: true })}.`;
    if (!tenure || tenure < product.minTenureMonths || tenure > product.maxTenureMonths)
      return `Choose a tenure from ${product.minTenureMonths} to ${product.maxTenureMonths} months.`;
    return null;
  };

  // Live EMI at the product's "from" rate while the customer picks amount and tenure.
  useEffect(() => {
    if (step !== 1 || !product || amountProblem()) {
      setLiveEmi(null);
      return;
    }
    let stale = false;
    const t = setTimeout(() => {
      products.loans
        .emi({ amountPaise: amountPaise!, tenureMonths: tenure!, rateBps: product.rateFromBps })
        .then((r) => {
          if (!stale) setLiveEmi(r.emiPaise);
        })
        .catch(() => !stale && setLiveEmi(null));
    }, 300);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, product, amountPaise, tenure]);

  const toReview = async () => {
    if (!product || !amountPaise || !tenure) return;
    if (purpose.trim().length < 3 || purpose.trim().length > 200) return setFormError("Tell us what the loan is for (3 to 200 characters).");
    if (!employment) return setFormError("Choose your employment type.");
    if (!income) return setFormError("Enter your monthly income in rupees.");
    if (!accountId) return setFormError("Choose the account to receive the money.");
    if (!consent) return setFormError("Please tick the box to agree this is a sandbox application.");
    setFormError(null);
    setBusy(true);
    try {
      // The rate depends on the sandbox score; eligibility returns it for this product (TD §5.4).
      const e = await products.loans.eligibility({ productCode: product.code, monthlyIncomePaise: income, tenureMonths: tenure });
      const emi = await products.loans.emi({ amountPaise, tenureMonths: tenure, rateBps: e.offeredRateBps });
      setOffer({ rateBps: e.offeredRateBps, emiPaise: emi.emiPaise, score: e.sandboxScore, maxEligiblePaise: e.maxEligibleAmountPaise });
      keyRef.current = null;
      setStep(3);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!product || !amountPaise || !tenure || !income || !employment || busy) return;
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setFormError(null);
    try {
      const r = await products.loans.apply(
        {
          productCode: product.code,
          amountPaise,
          tenureMonths: tenure,
          purpose: purpose.trim(),
          employmentType: employment,
          monthlyIncomePaise: income,
          disbursalAccountId: accountId,
          consent: true,
        },
        keyRef.current,
      );
      setSubmitted(r);
      setStep(4);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <LoansHeader tab="apply" />
      <LoadState error={error} loading={loading && !catalogue} onRetry={reload} what="loan products" />
      {catalogue && (
        <>
          <Stepper steps={STEPS} current={step} />
          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 p-5 sm:p-6">
              {step === 0 && (
                <div className="space-y-4">
                  <h2 className="text-h2 text-ink-900">Which loan do you need?</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {catalogue.map((p) => (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => {
                          setCode(p.code);
                          setStep(1);
                        }}
                        className={cn("rounded-card border p-4 text-left hover:border-royal-blue", code === p.code ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                      >
                        <span className="block text-body font-semibold text-ink-900">{p.name}</span>
                        <span className="block text-small text-body-secondary">
                          From {pct(p.rateFromBps)} · up to {lakhCrore(p.maxAmountPaise)} · {p.tenureText}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {step === 1 && product && (
                <form
                  className="space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const p = amountProblem();
                    setFormError(p);
                    if (!p) setStep(2);
                  }}
                  noValidate
                >
                  <h2 className="text-h2 text-ink-900">{product.name}: how much and for how long?</h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="loan-amount">Loan amount (₹)</Label>
                      <Input id="loan-amount" inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="e.g. 500000" />
                      <p className="text-small text-body-secondary">
                        {formatINR(product.minAmountPaise, { whole: true })} to {formatINR(product.maxAmountPaise, { whole: true })}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="loan-tenure">Tenure (months)</Label>
                      <Input id="loan-tenure" inputMode="numeric" value={tenureText} onChange={(e) => setTenureText(e.target.value)} placeholder="e.g. 36" />
                      <p className="text-small text-body-secondary">
                        {product.minTenureMonths} to {product.maxTenureMonths} months
                      </p>
                    </div>
                  </div>
                  <div className="rounded-card bg-canvas p-4" aria-live="polite">
                    <p className="text-small text-body-secondary">EMI from</p>
                    <p className="text-h2 font-semibold text-deep-navy" data-testid="live-emi">
                      {liveEmi !== null ? formatINR(liveEmi, { whole: true }) : "—"}
                    </p>
                    <p className="text-small text-body-secondary">At {pct(product.rateFromBps)} p.a. Your rate depends on your sandbox score — you’ll see it before you submit.</p>
                  </div>
                  <ErrorText>{formError}</ErrorText>
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" variant="secondary" onClick={() => setStep(0)}>
                      Back
                    </Button>
                    <Button type="submit">Continue</Button>
                  </div>
                </form>
              )}

              {step === 2 && product && (
                <form
                  className="space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void toReview();
                  }}
                  noValidate
                >
                  <h2 className="text-h2 text-ink-900">About you</h2>
                  <div className="space-y-2">
                    <Label htmlFor="purpose">What is the loan for?</Label>
                    <Input id="purpose" maxLength={200} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Home renovation" />
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="mb-1 text-small font-medium text-ink-900">Employment type</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {EMPLOYMENT_OPTIONS.map(([c, label]) => (
                        <label
                          key={c}
                          htmlFor={`emp-${c}`}
                          className={cn("flex cursor-pointer items-center gap-3 rounded-control border p-3", employment === c ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                        >
                          <input type="radio" id={`emp-${c}`} name="employment" checked={employment === c} onChange={() => setEmployment(c)} className="h-4 w-4 accent-royal-blue" />
                          <span className="text-body text-ink-900">{label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="space-y-2">
                    <Label htmlFor="loan-income">Monthly income (₹)</Label>
                    <Input id="loan-income" inputMode="numeric" value={incomeText} onChange={(e) => setIncomeText(e.target.value)} placeholder="e.g. 80000" />
                  </div>
                  <AccountPicker value={accountId} onChange={setAccountId} label="Pay the loan into (EMIs are taken from here too)" id="disbursal-account" />
                  <label htmlFor="loan-consent" className="flex items-start gap-3">
                    <input type="checkbox" id="loan-consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-5 w-5 accent-royal-blue" />
                    <span className="text-body text-ink-900">I agree this is a sandbox application</span>
                  </label>
                  <ErrorText>{formError}</ErrorText>
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                      Back
                    </Button>
                    <Button type="submit" loading={busy} loadingText="Checking…">
                      Review
                    </Button>
                  </div>
                </form>
              )}

              {step === 3 && product && offer && amountPaise && tenure && (
                <div className="space-y-5">
                  <h2 className="text-h2 text-ink-900">Check your application</h2>
                  <SummaryRows
                    rows={[
                      ["Loan", product.name],
                      ["Amount", formatINR(amountPaise, { whole: true })],
                      ["Tenure", `${tenure} months`],
                      ["Your rate", `${pct(offer.rateBps)} p.a. (fixed for the life of the loan)`],
                      ["Monthly EMI", formatINR(offer.emiPaise, { whole: true })],
                      ["Processing fee", product.processingFee.kind === "NIL" ? "Nil" : formatINR(feeFor(product, amountPaise))],
                      ["Purpose", purpose.trim()],
                      ["Into", account ? accountTypeLabel(account) : ""],
                      ["Score", <ScoreLabel key="s" score={offer.score} />],
                    ]}
                  />
                  {offer.maxEligiblePaise < amountPaise && (
                    <p className="rounded-control border border-warning/40 bg-[#FEF4E2] p-3 text-small text-ink-900">
                      Based on your income, you may be eligible for up to {formatINR(offer.maxEligiblePaise, { whole: true })}. You can still apply — our team will review
                      it.
                    </p>
                  )}
                  <p className="text-small text-body-secondary">No money moves until the loan is approved. Approval usually pays the money straight into your account.</p>
                  <ErrorText>{formError}</ErrorText>
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" variant="secondary" onClick={() => setStep(2)} disabled={busy}>
                      Back
                    </Button>
                    <Button loading={busy} loadingText="Submitting…" onClick={() => void submit()}>
                      Submit application
                    </Button>
                  </div>
                </div>
              )}

              {step === 4 && submitted && (
                <div className="space-y-4" data-testid="application-submitted">
                  <CheckCircle2 className="h-12 w-12 text-success" aria-hidden />
                  <h2 className="text-h2 text-ink-900">Application submitted</h2>
                  <p className="text-body text-ink-700">
                    Your reference is <strong className="font-mono" data-testid="application-reference">{submitted.reference}</strong>.
                  </p>
                  <TonePill {...applicationStatusText(submitted.status, comfort)} />
                  {submitted.rateBps !== null && submitted.emiPaise !== null && (
                    <p className="text-small text-body-secondary">
                      Rate {pct(submitted.rateBps)} p.a. · EMI {formatINR(submitted.emiPaise, { whole: true })}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-3">
                    <Button asChild>
                      <Link href={`/loans/applications/${submitted.id}`}>Track application</Link>
                    </Button>
                    <Button asChild variant="secondary">
                      <Link href="/loans">Back to loans</Link>
                    </Button>
                  </div>
                </div>
              )}
            </Card>
            <aside className="space-y-4">
              {product && (
                <Card className="p-5 space-y-1">
                  <h2 className="text-h3 text-ink-900">{product.name}</h2>
                  <p className="text-small text-body-secondary">{product.tagline}</p>
                  <SummaryRows
                    rows={[
                      ["Interest from", pct(product.rateFromBps)],
                      ["Up to", lakhCrore(product.maxAmountPaise)],
                      ["Tenure", product.tenureText],
                      ["Processing fee", product.feeText],
                    ]}
                  />
                </Card>
              )}
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">Sandbox: no credit bureau is contacted and no documents are needed.</p>
              <CallUsNote text="Questions about a loan? Call us" />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
