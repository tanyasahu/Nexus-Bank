"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import {
  products,
  type DepositProductCode,
  type DepositProductInfo,
  type DepositQuote,
  type DepositQuoteRequest,
  type DepositRateSlab,
  type DepositSummary,
  type InterestPayout,
} from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AccountPicker, COMFORT_CONFIRM_PAISE, ConfirmTwice, ErrorText, Stepper, SummaryRows, accountTypeLabel, errorMessage } from "@/components/payments/shared";
import { DepositsHeader, PAYOUT_LABEL, depositSubline } from "@/components/products/deposits-nav";
import { ActionFailed, LoadState, ProductOtp, longDate, pct, useLoad, useProductAction } from "@/components/products/ui";

const STEPS = ["Deposit", "Review", "Authenticate", "Done"];
const TAX_SAVER_MONTHS = 60;

export default function NewDepositPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <CreateDeposit />
    </Suspense>
  );
}

function CreateDeposit() {
  const params = useSearchParams();
  const { overview, comfort } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const { data: catalogue, error, loading, reload } = useLoad(() => products.deposits.products(), []);
  const { data: rates } = useLoad(() => products.deposits.rates(), []);
  const action = useProductAction<DepositSummary>();

  const [code, setCode] = useState<DepositProductCode>((params.get("product") as DepositProductCode) || "REGULAR_FD");
  const [payout, setPayout] = useState<InterestPayout>("CUMULATIVE");
  const [amountText, setAmountText] = useState("");
  const [monthsText, setMonthsText] = useState("12");
  const [daysText, setDaysText] = useState("0");
  const [fundingId, setFundingId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [quote, setQuote] = useState<DepositQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [step, setStep] = useState(0);
  const [confirmLarge, setConfirmLarge] = useState(false);

  const product = catalogue?.find((p) => p.code === code) ?? null;
  const isRd = code === "RECURRING";
  const isTaxSaver = code === "TAX_SAVER_FD";
  const amountPaise = parseRupeesToPaise(amountText);
  const months = isTaxSaver ? TAX_SAVER_MONTHS : /^\d+$/.test(monthsText) ? Number(monthsText) : null;
  const days = isRd || isTaxSaver ? 0 : /^\d+$/.test(daysText) ? Number(daysText) : null;
  const funding = accounts.find((a) => a.id === fundingId);

  const request: DepositQuoteRequest | null =
    amountPaise && months !== null && days !== null
      ? isRd
        ? { product: code, instalmentPaise: amountPaise, tenureMonths: months }
        : { product: code, payout, amountPaise, tenureMonths: months, ...(isTaxSaver ? {} : { tenureDays: days }) }
      : null;
  const requestKey = JSON.stringify(request);

  // Live quote: rate, maturity date and value update as the customer types.
  useEffect(() => {
    setQuote(null);
    if (!request) {
      setQuoteError(null);
      return;
    }
    let stale = false;
    setQuoting(true);
    const t = setTimeout(() => {
      products.deposits
        .quote(request)
        .then((q) => {
          if (stale) return;
          setQuote(q);
          setQuoteError(null);
        })
        .catch((e) => !stale && setQuoteError(errorMessage(e)))
        .finally(() => !stale && setQuoting(false));
    }, 350);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const selectProduct = (p: DepositProductInfo) => {
    if (!p.available || p.code === "SWEEP_FD") return;
    setCode(p.code);
    setPayout("CUMULATIVE");
    if (p.code === "RECURRING") setMonthsText("12");
  };

  const toReview = () => {
    if (!quote || !request || !fundingId) return;
    action.reset();
    setConfirmLarge(false);
    setStep(1);
  };

  const outcome = action.outcome;
  // Comfort rule: confirm twice above ₹50,000 of money moving now (the amount, or the first RD instalment).
  const needsConfirm = comfort && (amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;
  const current = outcome?.status === "DONE" ? 3 : action.created ? 2 : step;

  return (
    <div>
      <DepositsHeader tab="new" />
      <LoadState error={error} loading={loading && !catalogue} onRetry={reload} what="deposit types" />
      {catalogue && (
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
                  }}
                />
              ) : outcome?.status === "DONE" && outcome.result ? (
                <DepositReceipt deposit={outcome.result} fundedFrom={funding ? accountTypeLabel(funding) : ""} />
              ) : action.created ? (
                <ProductOtp action={action} submitLabel="Confirm and open deposit" />
              ) : step === 0 ? (
                <form
                  className="space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    toReview();
                  }}
                  noValidate
                >
                  <fieldset className="space-y-2">
                    <legend className="mb-1 text-small font-medium text-ink-900">Type of deposit</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {catalogue.map((p) => {
                        const unavailable = !p.available || p.code === "SWEEP_FD";
                        return (
                          <button
                            key={p.code}
                            type="button"
                            role="radio"
                            aria-checked={code === p.code}
                            aria-disabled={unavailable}
                            disabled={unavailable}
                            onClick={() => selectProduct(p)}
                            data-testid={`deposit-type-${p.code}`}
                            className={cn(
                              "rounded-card border p-4 text-left",
                              code === p.code ? "border-royal-blue bg-[#EEF2FF]" : "border-border bg-white",
                              unavailable && "cursor-not-allowed border-dashed opacity-70",
                            )}
                          >
                            <span className="block text-body font-semibold text-ink-900">{p.name}</span>
                            <span className="block text-small text-body-secondary">
                              {p.rateText} · {p.tenureText}
                            </span>
                            {unavailable && <span className="mt-1 block text-small text-ink-700">{p.unavailableReason ?? "Not available in this sandbox"}</span>}
                            {!unavailable && !p.prematureAllowed && <span className="mt-1 block text-small text-ink-700">No early withdrawal</span>}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {product && !isRd && product.payoutOptions.length > 1 && (
                    <fieldset className="space-y-2">
                      <legend className="mb-1 text-small font-medium text-ink-900">Interest</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {product.payoutOptions.map((o) => (
                          <label
                            key={o}
                            htmlFor={`payout-${o}`}
                            className={cn("flex cursor-pointer items-start gap-3 rounded-control border p-3", payout === o ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                          >
                            <input type="radio" id={`payout-${o}`} name="payout" checked={payout === o} onChange={() => setPayout(o)} className="mt-1 h-4 w-4 accent-royal-blue" />
                            <span>
                              <span className="block text-body text-ink-900">{PAYOUT_LABEL[o]}</span>
                              <span className="block text-small text-body-secondary">
                                {o === "CUMULATIVE" ? "Interest grows with the deposit and is paid at maturity." : "Interest is paid to your account every quarter. Needs 6 months or more."}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="deposit-amount">{isRd ? "Monthly instalment (₹)" : "Amount (₹)"}</Label>
                      <Input id="deposit-amount" inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder={isRd ? "e.g. 5000" : "e.g. 100000"} />
                      <p className="text-small text-body-secondary">
                        {isRd
                          ? "₹500 to ₹1,00,000 a month, in steps of ₹100. The first instalment is taken today."
                          : `At least ${formatINR(product?.minAmountPaise ?? 1_000_000, { whole: true })}${isTaxSaver ? " · up to ₹1,50,000 per financial year" : ""}.`}
                      </p>
                    </div>
                    {isTaxSaver ? (
                      <div className="space-y-2">
                        <p className="text-small font-medium text-ink-900">Tenure</p>
                        <p className="rounded-control bg-canvas p-3 text-body text-ink-900">5 years (60 months) lock-in</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                          <Label htmlFor="deposit-months">{isRd ? "Instalments (months)" : "Months"}</Label>
                          <Input id="deposit-months" inputMode="numeric" value={monthsText} onChange={(e) => setMonthsText(e.target.value)} />
                        </div>
                        {!isRd && (
                          <div className="space-y-2">
                            <Label htmlFor="deposit-days">Days</Label>
                            <Input id="deposit-days" inputMode="numeric" value={daysText} onChange={(e) => setDaysText(e.target.value)} />
                          </div>
                        )}
                        <p className="col-span-2 text-small text-body-secondary">{isRd ? "6 to 120 months." : "From 7 days to 10 years."}</p>
                      </div>
                    )}
                  </div>

                  <AccountPicker value={fundingId} onChange={setFundingId} label={isRd ? "Take instalments from (interest and maturity paid here too)" : "Pay from (interest and maturity paid here too)"} id="funding-account" />

                  <QuotePanel quote={quote} quoting={quoting && !!request} error={quoteError} isRd={isRd} payout={isRd ? "CUMULATIVE" : payout} />

                  <Button type="submit" disabled={!quote || !fundingId}>
                    Review
                  </Button>
                </form>
              ) : (
                quote &&
                amountPaise &&
                months !== null && (
                  <div className="space-y-5">
                    <h2 className="text-h2 text-ink-900">Check before you open</h2>
                    <SummaryRows
                      rows={[
                        ["Deposit", product?.name ?? code],
                        [isRd ? "Monthly instalment" : "Amount", formatINR(amountPaise)],
                        ...(!isRd ? ([["Interest", PAYOUT_LABEL[payout]]] as [string, string][]) : []),
                        ["Tenure", isRd ? `${months} instalments` : `${months} months${days ? ` ${days} days` : ""}`],
                        ["Rate", `${pct(quote.rateBps)} p.a.`],
                        ["Matures on", longDate(quote.maturityDate)],
                        [payout === "QUARTERLY" && !isRd ? "Paid back at maturity" : "Maturity value", <strong key="m">{formatINR(quote.projectedMaturityPaise)}</strong>],
                        ["Interest you’ll earn", formatINR(quote.projectedInterestPaise)],
                        ["From", funding ? accountTypeLabel(funding) : ""],
                      ]}
                    />
                    {isTaxSaver && <p className="text-small text-ink-700">Tax Saver FDs can’t be withdrawn early — the money is locked for 5 years.</p>}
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
                          void action.create((key) =>
                            products.deposits.open(
                              {
                                product: code,
                                ...(isRd ? { instalmentPaise: amountPaise } : { payout, amountPaise }),
                                tenureMonths: months,
                                ...(isRd || isTaxSaver ? {} : { tenureDays: days ?? 0 }),
                                fundingAccountId: fundingId,
                              },
                              key,
                            ),
                          )
                        }
                      >
                        Open deposit · {formatINR(amountPaise)}
                      </Button>
                    </div>
                  </div>
                )
              )}
            </Card>
            <aside className="space-y-4">
              {rates && <RatesCard rates={rates} />}
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
                Sandbox: no real money is deposited. Opening a deposit doesn’t count toward your daily transfer limit.
              </p>
              <CallUsNote text="Not sure? Call us before you invest" />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

function QuotePanel({ quote, quoting, error, isRd, payout }: { quote: DepositQuote | null; quoting: boolean; error: string | null; isRd: boolean; payout: InterestPayout }) {
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!quote) return quoting ? <p role="status" className="text-small text-body-secondary">Working out your returns…</p> : null;
  return (
    <div className="space-y-2 rounded-card bg-canvas p-4" aria-live="polite" data-testid="deposit-quote">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-small text-body-secondary">Rate</p>
        <p className="text-h3 text-ink-900" data-testid="quote-rate">
          {pct(quote.rateBps)} p.a.
        </p>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-small text-body-secondary">{payout === "QUARTERLY" && !isRd ? "Paid back at maturity" : "Maturity value"}</p>
        <p className="text-h3 text-ink-900" data-testid="quote-maturity">
          {formatINR(quote.projectedMaturityPaise)}
        </p>
      </div>
      <p className="text-small text-body-secondary">
        Matures on {longDate(quote.maturityDate)} · interest {formatINR(quote.projectedInterestPaise)}
        {quote.quarterlyPayoutEstimatePaise !== null ? ` · about ${formatINR(quote.quarterlyPayoutEstimatePaise)} paid each quarter` : ""}
      </p>
      {quote.taxSaverRemainingThisFyPaise !== null && (
        <p className="text-small text-ink-700">You can still put {formatINR(quote.taxSaverRemainingThisFyPaise, { whole: true })} into Tax Saver FDs this financial year.</p>
      )}
      {isRd && <p className="text-small text-body-secondary">Assumes every instalment is taken on its due date.</p>}
    </div>
  );
}

function slabText(s: DepositRateSlab): string {
  if (s.fromDays !== undefined) return `${s.fromDays}${s.toDays !== undefined ? `–${s.toDays}` : "+"} days`;
  if (s.fromMonths !== undefined) return s.fromMonths === s.toMonths ? `${s.fromMonths} months` : `${s.fromMonths}${s.toMonths !== undefined ? `–${s.toMonths}` : "+"} months`;
  return "";
}

function RatesCard({ rates }: { rates: DepositRateSlab[] }) {
  const groups: [string, DepositRateSlab[]][] = [
    ["Regular FD", rates.filter((r) => r.product === "REGULAR_FD")],
    ["Recurring Deposit", rates.filter((r) => r.product === "RECURRING")],
    ["Tax Saver FD", rates.filter((r) => r.product === "TAX_SAVER_FD")],
  ];
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-h3 text-ink-900">Interest rates</h2>
      {groups
        .filter(([, list]) => list.length > 0)
        .map(([name, list]) => (
          <div key={name}>
            <p className="text-small font-semibold text-ink-900">{name}</p>
            <ul className="text-small text-ink-700">
              {list.map((s, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>{slabText(s)}</span>
                  <span className="tabular">{pct(s.rateBps)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </Card>
  );
}

function DepositReceipt({ deposit, fundedFrom }: { deposit: DepositSummary; fundedFrom: string }) {
  return (
    <div className="space-y-5" data-testid="deposit-done">
      <div className="space-y-2 text-center">
        <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
        <p className="text-display text-deep-navy">Your {deposit.productName} is open</p>
        <p className="text-body text-ink-700">{depositSubline(deposit, false)}</p>
      </div>
      <SummaryRows
        rows={[
          ["Deposit number", <span key="n" className="font-mono" data-testid="deposit-number">{deposit.depositNumber}</span>],
          [deposit.product === "RECURRING" ? "First instalment" : "Amount", formatINR(deposit.product === "RECURRING" ? deposit.instalmentPaise ?? 0 : deposit.principalPaise)],
          ["Rate", `${pct(deposit.rateBps)} p.a.`],
          ["Opened on", longDate(deposit.openedOn)],
          ["Matures on", longDate(deposit.maturityDate)],
          ["Maturity value", formatINR(deposit.projectedMaturityPaise)],
          ["From", fundedFrom],
        ]}
      />
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href={`/deposits/${deposit.id}`}>View deposit</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/deposits">My deposits</Link>
        </Button>
      </div>
    </div>
  );
}
