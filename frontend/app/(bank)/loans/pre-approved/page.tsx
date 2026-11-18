"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import { products, type PreApprovedResult } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AccountPicker, COMFORT_CONFIRM_PAISE, ConfirmTwice, ErrorText, Stepper, SummaryRows, accountTypeLabel, errorMessage } from "@/components/payments/shared";
import { LoansHeader } from "@/components/products/loans-nav";
import { ActionFailed, LoadState, ProductOtp, pct, useLoad, useProductAction } from "@/components/products/ui";

const STEPS = ["Amount", "Review", "Authenticate", "Done"];

/** DERIVED screen (TD §12): the design has only the "Get it now" banner. Instant — no admin review (ADR-0021 §4). */
export default function PreApprovedLoanPage() {
  const { overview, comfort } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const { data: offer, error, loading, reload } = useLoad(() => products.loans.preApproved(), []);
  const action = useProductAction<PreApprovedResult>();
  const [step, setStep] = useState(0);
  const [amountText, setAmountText] = useState("");
  const [tenureText, setTenureText] = useState("36");
  const [accountId, setAccountId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [emiPaise, setEmiPaise] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);

  const amountPaise = parseRupeesToPaise(amountText);
  const tenure = /^\d+$/.test(tenureText) ? Number(tenureText) : null;
  const feePaise = offer && amountPaise ? Math.floor((amountPaise * offer.feeBps + 5000) / 10000) : 0;
  const account = accounts.find((a) => a.id === accountId);

  const toReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offer || offer.rateBps === null || offer.maxAmountPaise === null) return;
    if (!amountPaise || amountPaise % 100 !== 0 || amountPaise < offer.minAmountPaise || amountPaise > offer.maxAmountPaise)
      return setFormError(`Choose an amount in whole rupees from ${formatINR(offer.minAmountPaise, { whole: true })} to ${formatINR(offer.maxAmountPaise, { whole: true })}.`);
    if (!tenure || tenure < offer.minTenureMonths || tenure > offer.maxTenureMonths)
      return setFormError(`Choose a tenure from ${offer.minTenureMonths} to ${offer.maxTenureMonths} months.`);
    if (!accountId) return setFormError("Choose the account to receive the money.");
    setFormError(null);
    setBusy(true);
    try {
      const r = await products.loans.emi({ amountPaise, tenureMonths: tenure, rateBps: offer.rateBps });
      setEmiPaise(r.emiPaise);
      action.reset();
      setConfirmLarge(false);
      setStep(1);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const needsConfirm = comfort && (amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;
  const outcome = action.outcome;
  const current = outcome?.status === "DONE" ? 3 : action.created ? 2 : step;

  return (
    <div>
      <LoansHeader tab="other" />
      <LoadState error={error} loading={loading && !offer} onRetry={reload} what="your offer" />
      {offer && !offer.eligible && !outcome && (
        <Card className="max-w-2xl space-y-3 p-6">
          <h2 className="text-h2 text-ink-900">No pre-approved offer right now</h2>
          <p className="text-body text-ink-700">You can still apply for a personal loan — our team reviews it.</p>
          <Button asChild>
            <Link href="/loans/apply?product=PL">Apply for a personal loan</Link>
          </Button>
        </Card>
      )}
      {offer && (offer.eligible || outcome) && offer.rateBps !== null && offer.maxAmountPaise !== null && (
        <>
          <Stepper steps={STEPS} current={current} />
          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 p-5 sm:p-6">
              {outcome?.status === "FAILED" ? (
                <ActionFailed
                  code={outcome.failureCode}
                  onRestart={() => {
                    action.reset();
                    setStep(0);
                    void reload();
                  }}
                />
              ) : outcome?.status === "DONE" && outcome.result ? (
                <div className="space-y-4 text-center" data-testid="preapproved-done">
                  <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
                  <p className="text-display text-deep-navy">Money is in your account</p>
                  <p className="text-body text-ink-700">
                    {formatINR(outcome.result.creditedPaise)} was credited{account ? ` to ${accountTypeLabel(account)}` : ""} after the{" "}
                    {formatINR(outcome.result.feePaise)} processing fee.
                  </p>
                  <p className="text-small text-body-secondary">
                    Reference <span className="font-mono" data-testid="application-reference">{outcome.result.reference}</span>
                  </p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <Button asChild>
                      <Link href={`/loans/${outcome.result.loanId}`}>See your loan</Link>
                    </Button>
                    <Button asChild variant="secondary">
                      <Link href={`/loans/applications/${outcome.result.applicationId}`}>Track application</Link>
                    </Button>
                  </div>
                </div>
              ) : action.created ? (
                <ProductOtp action={action} submitLabel="Confirm and get the money" />
              ) : step === 0 ? (
                <form className="space-y-5" onSubmit={toReview} noValidate>
                  <h2 className="text-h2 text-ink-900">Pre-approved personal loan up to {formatINR(offer.maxAmountPaise, { whole: true })}</h2>
                  <p className="text-small text-body-secondary">
                    {pct(offer.rateBps)} p.a. · {offer.feeBps / 100}% processing fee · money in your account in 10 seconds · no documents
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="pa-amount">Amount (₹)</Label>
                      <Input id="pa-amount" inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="e.g. 200000" />
                      <p className="text-small text-body-secondary">
                        {formatINR(offer.minAmountPaise, { whole: true })} to {formatINR(offer.maxAmountPaise, { whole: true })}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="pa-tenure">Tenure (months)</Label>
                      <Input id="pa-tenure" inputMode="numeric" value={tenureText} onChange={(e) => setTenureText(e.target.value)} />
                      <p className="text-small text-body-secondary">
                        {offer.minTenureMonths} to {offer.maxTenureMonths} months
                      </p>
                    </div>
                  </div>
                  <AccountPicker value={accountId} onChange={setAccountId} label="Pay the money into (EMIs are taken from here too)" id="pa-account" />
                  <ErrorText>{formError}</ErrorText>
                  <Button type="submit" loading={busy} loadingText="Checking…">
                    Continue
                  </Button>
                </form>
              ) : (
                amountPaise &&
                tenure && (
                  <div className="space-y-5">
                    <h2 className="text-h2 text-ink-900">Check before you confirm</h2>
                    <SummaryRows
                      rows={[
                        ["Loan amount", formatINR(amountPaise, { whole: true })],
                        ["Rate", `${pct(offer.rateBps)} p.a. (fixed)`],
                        ["Tenure", `${tenure} months`],
                        ["Monthly EMI", emiPaise !== null ? formatINR(emiPaise, { whole: true }) : "—"],
                        ["Processing fee", formatINR(feePaise)],
                        ["You get", <strong key="net">{formatINR(amountPaise - feePaise)}</strong>],
                        ["Into", account ? accountTypeLabel(account) : ""],
                      ]}
                    />
                    <p className="text-small text-body-secondary">EMIs are taken automatically from this account each month. No penalty is charged in the sandbox.</p>
                    {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={amountPaise} />}
                    <ErrorText>{action.error}</ErrorText>
                    <div className="flex flex-wrap gap-3">
                      <Button type="button" variant="secondary" onClick={() => setStep(0)} disabled={action.submitting}>
                        Back
                      </Button>
                      <Button
                        disabled={needsConfirm && !confirmLarge}
                        loading={action.submitting}
                        loadingText="Processing…"
                        onClick={() =>
                          void action.create((key) => products.loans.acceptPreApproved({ amountPaise, tenureMonths: tenure, disbursalAccountId: accountId }, key))
                        }
                      >
                        Get {formatINR(amountPaise, { whole: true })} now
                      </Button>
                    </div>
                  </div>
                )
              )}
            </Card>
            <aside className="space-y-4">
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">NEXUS will never call you to ask for this OTP.</p>
              <CallUsNote text="Not sure? Call us before you borrow" />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
