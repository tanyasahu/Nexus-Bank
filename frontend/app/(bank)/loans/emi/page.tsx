"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import { products, type Eligibility, type EmiResult, type LoanProduct, type LoanProductCode } from "@/lib/products-api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, SummaryRows, errorMessage } from "@/components/payments/shared";
import { LoansHeader, ScoreLabel } from "@/components/products/loans-nav";
import { LoadState, pct, useLoad } from "@/components/products/ui";

export default function EmiPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <EmiAndEligibility />
    </Suspense>
  );
}

/** "10.49" → 1049 bps. */
function parseRateBps(text: string): number | null {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(text.trim())) return null;
  return Math.round(Number(text) * 100);
}

function EmiAndEligibility() {
  const params = useSearchParams();
  const { data: catalogue, error, loading, reload } = useLoad(() => products.loans.products(), []);
  const [code, setCode] = useState<LoanProductCode>((params.get("product") as LoanProductCode) || "PL");
  const product = catalogue?.find((p) => p.code === code) ?? catalogue?.[0];

  return (
    <div>
      <LoansHeader tab="emi" />
      <LoadState error={error} loading={loading && !catalogue} onRetry={reload} what="loan products" />
      {catalogue && product && (
        <div className="space-y-6">
          <div role="radiogroup" aria-label="Loan type" className="flex flex-wrap gap-2">
            {catalogue.map((p) => (
              <button
                key={p.code}
                type="button"
                role="radio"
                aria-checked={p.code === product.code}
                onClick={() => setCode(p.code)}
                className={cn(
                  "rounded-pill border px-4 py-2 text-small font-medium",
                  p.code === product.code ? "border-royal-blue bg-[#EEF2FF] text-ink-900" : "border-border bg-white text-ink-700",
                )}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <EmiCalculator key={`emi-${product.code}`} product={product} />
            <EligibilityCheck key={`elig-${product.code}`} product={product} />
          </div>
        </div>
      )}
    </div>
  );
}

function EmiCalculator({ product }: { product: LoanProduct }) {
  const [amountText, setAmountText] = useState(String(Math.min(product.maxAmountPaise, Math.max(product.minAmountPaise, 5_00_000_00)) / 100));
  const [tenureText, setTenureText] = useState(String(Math.min(product.maxTenureMonths, Math.max(product.minTenureMonths, 36))));
  const [rateText, setRateText] = useState((product.rateFromBps / 100).toFixed(2));
  const [result, setResult] = useState<EmiResult | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);

  const amountPaise = parseRupeesToPaise(amountText);
  const tenure = /^\d+$/.test(tenureText) ? Number(tenureText) : null;
  const rateBps = parseRateBps(rateText);
  const valid = !!amountPaise && amountPaise >= 100 && !!tenure && tenure >= 1 && tenure <= 480 && !!rateBps;

  // Live: recalculate shortly after the customer stops typing.
  useEffect(() => {
    if (!valid) {
      setResult(null);
      return;
    }
    let stale = false;
    const t = setTimeout(() => {
      products.loans
        .emi({ amountPaise: amountPaise!, tenureMonths: tenure!, rateBps: rateBps! })
        .then((r) => !stale && (setResult(r), setCalcError(null)))
        .catch((e) => !stale && setCalcError(errorMessage(e)));
    }, 300);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [valid, amountPaise, tenure, rateBps]);

  const principalShare = result && amountPaise ? Math.round((amountPaise / Math.max(1, result.totalPayablePaise)) * 100) : 0;

  return (
    <Card className="min-w-0 space-y-5 p-5 sm:p-6">
      <h2 className="text-h2 text-ink-900">EMI calculator</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="emi-amount">Loan amount (₹)</Label>
          <Input id="emi-amount" inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="emi-tenure">Tenure (months)</Label>
          <Input id="emi-tenure" inputMode="numeric" value={tenureText} onChange={(e) => setTenureText(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="emi-rate">Interest rate (% p.a.)</Label>
          <Input id="emi-rate" inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value)} />
        </div>
      </div>
      <p className="text-small text-body-secondary">
        {product.name}: {formatINR(product.minAmountPaise, { whole: true })} to {formatINR(product.maxAmountPaise, { whole: true })} · {product.minTenureMonths}–
        {product.maxTenureMonths} months · from {pct(product.rateFromBps)} p.a.
      </p>
      {!valid && <p className="text-small text-error">Enter an amount, a tenure in months and a rate like 10.49.</p>}
      <ErrorText>{calcError}</ErrorText>
      {result && valid && (
        <div className="space-y-4" aria-live="polite">
          <div className="rounded-card bg-canvas p-4">
            <p className="text-small text-body-secondary">Monthly EMI</p>
            <p className="text-display font-semibold text-deep-navy break-words" data-testid="emi-value">
              {formatINR(result.emiPaise, { whole: true })}
            </p>
          </div>
          <SummaryRows
            rows={[
              ["Principal", formatINR(amountPaise!)],
              ["Total interest", formatINR(result.totalInterestPaise)],
              ["Total payable", formatINR(result.totalPayablePaise)],
            ]}
          />
          <div>
            <div className="flex h-3 w-full overflow-hidden rounded-pill bg-canvas" role="img" aria-label={`Principal ${principalShare}%, interest ${100 - principalShare}%`}>
              <div className="h-full bg-module-loans" style={{ width: `${principalShare}%` }} />
              <div className="h-full bg-gold" style={{ width: `${100 - principalShare}%` }} />
            </div>
            <div className="mt-2 flex gap-4 text-small text-ink-700">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-module-loans" aria-hidden />
                Principal {principalShare}%
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-gold" aria-hidden />
                Interest {100 - principalShare}%
              </span>
            </div>
          </div>
          {result.schedulePreview.length > 0 && (
            <details className="rounded-control border border-border p-3">
              <summary className="cursor-pointer text-small font-semibold text-royal-blue">First {result.schedulePreview.length} months</summary>
              <table className="mt-3 w-full text-small">
                <thead>
                  <tr className="border-b border-border text-left text-body-secondary">
                    <th scope="col" className="py-1 pr-2 font-medium">Month</th>
                    <th scope="col" className="py-1 pr-2 text-right font-medium">Principal</th>
                    <th scope="col" className="py-1 pr-2 text-right font-medium">Interest</th>
                    <th scope="col" className="py-1 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {result.schedulePreview.map((r) => (
                    <tr key={r.seq} className="border-b border-border last:border-0">
                      <td className="py-1 pr-2">{r.seq}</td>
                      <td className="py-1 pr-2 text-right tabular">{r.principalPaise !== undefined ? formatINR(r.principalPaise, { symbol: false }) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular">{r.interestPaise !== undefined ? formatINR(r.interestPaise, { symbol: false }) : "—"}</td>
                      <td className="py-1 text-right tabular">{r.closingPrincipalPaise !== undefined ? formatINR(r.closingPrincipalPaise, { symbol: false }) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <p className="text-small text-body-secondary">EMIs are rounded up to the next rupee. Your actual rate depends on your sandbox score and is fixed when you apply.</p>
        </div>
      )}
    </Card>
  );
}

function EligibilityCheck({ product }: { product: LoanProduct }) {
  const [incomeText, setIncomeText] = useState("");
  const [tenureText, setTenureText] = useState(String(Math.min(product.maxTenureMonths, Math.max(product.minTenureMonths, 36))));
  const [result, setResult] = useState<Eligibility | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const tenure = /^\d+$/.test(tenureText) ? Number(tenureText) : null;

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    const income = parseRupeesToPaise(incomeText);
    if (!income) return setCheckError("Enter your monthly income in rupees.");
    if (!tenure || tenure < product.minTenureMonths || tenure > product.maxTenureMonths)
      return setCheckError(`Choose a tenure from ${product.minTenureMonths} to ${product.maxTenureMonths} months.`);
    setBusy(true);
    setCheckError(null);
    try {
      setResult(await products.loans.eligibility({ productCode: product.code, monthlyIncomePaise: income, tenureMonths: tenure }));
    } catch (err) {
      setCheckError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="min-w-0 space-y-5 p-5 sm:p-6">
      <h2 className="text-h2 text-ink-900">Check your eligibility</h2>
      <form className="space-y-4" onSubmit={check} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="elig-income">Monthly income (₹)</Label>
            <Input id="elig-income" inputMode="numeric" value={incomeText} onChange={(e) => setIncomeText(e.target.value)} placeholder="e.g. 80000" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="elig-tenure">Tenure (months)</Label>
            <Input id="elig-tenure" inputMode="numeric" value={tenureText} onChange={(e) => setTenureText(e.target.value)} />
          </div>
        </div>
        <p className="text-small text-body-secondary">Existing EMIs on your NEXUS loans are filled in automatically.</p>
        <ErrorText>{checkError}</ErrorText>
        <Button type="submit" loading={busy} loadingText="Checking…">
          Check eligibility
        </Button>
      </form>
      {result && (
        <div className="space-y-4" aria-live="polite" data-testid="eligibility-result">
          <div className="rounded-card bg-canvas p-4">
            <p className="text-small text-body-secondary">You could borrow up to</p>
            <p className="text-display font-semibold text-deep-navy break-words">{formatINR(result.maxEligibleAmountPaise, { whole: true })}</p>
            {result.maxEligibleAmountPaise === 0 && (
              <p className="text-small text-ink-700">Based on your income and existing EMIs, this loan isn’t available right now.</p>
            )}
          </div>
          <SummaryRows
            rows={[
              ["Your rate", `${pct(result.offeredRateBps)} p.a.`],
              ["Existing EMIs with NEXUS", formatINR(result.existingEmiPaise)],
              ["Most you can pay each month (50% of income)", formatINR(result.maxEmiPaise)],
              ["Product maximum", formatINR(result.productMaxAmountPaise, { whole: true })],
              ["Score", <ScoreLabel key="s" score={result.sandboxScore} />],
            ]}
          />
          {result.maxEligibleAmountPaise > 0 && (
            <Button asChild>
              <Link href={`/loans/apply?product=${product.code}&amount=${result.maxEligibleAmountPaise / 100}&tenure=${tenure ?? ""}`}>Apply for this loan</Link>
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
