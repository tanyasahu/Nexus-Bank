"use client";

import Link from "next/link";
import { Zap } from "lucide-react";
import { formatINR } from "@/lib/money";
import { products, type LoanProduct, type LoanSummary } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoansHeader } from "@/components/products/loans-nav";
import { LoadState, ProgressBar, TonePill, lakhCrore, pct, shortDate, useLoad } from "@/components/products/ui";

export default function LoanMarketplacePage() {
  const { data: catalogue, error, loading, reload } = useLoad(() => products.loans.products(), []);
  const { data: offer } = useLoad(() => products.loans.preApproved(), []);
  const { data: loans } = useLoad(() => products.loans.list(), []);
  const active = (loans ?? []).filter((l) => l.status === "ACTIVE");

  return (
    <div className="space-y-6">
      <div>
        <LoansHeader tab="marketplace" />
        {offer?.eligible && offer.maxAmountPaise !== null && offer.rateBps !== null && (
          <section
            aria-labelledby="preapproved-h"
            className="flex flex-col gap-4 rounded-card bg-hero p-5 text-white shadow-e2 sm:flex-row sm:items-center sm:justify-between"
            data-testid="preapproved-banner"
          >
            <div className="min-w-0">
              <h2 id="preapproved-h" className="text-h3 break-words">
                <Zap className="mr-1 inline h-5 w-5 text-gold" aria-hidden />
                Pre-approved personal loan up to {formatINR(offer.maxAmountPaise, { whole: true })}
              </h2>
              <p className="mt-1 text-small opacity-90">From {pct(offer.rateBps)} p.a. · money in your account in 10 seconds · no documents</p>
            </div>
            <Button asChild variant="secondary" className="shrink-0">
              <Link href="/loans/pre-approved">Get it now</Link>
            </Button>
          </section>
        )}
      </div>

      {active.length > 0 && (
        <section aria-labelledby="your-loans" className="space-y-3">
          <h2 id="your-loans" className="text-h2 text-ink-900">
            Your loans
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {active.map((l) => (
              <LoanTile key={l.id} loan={l} />
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="marketplace" className="space-y-3">
        <h2 id="marketplace" className="sr-only">
          Loan marketplace
        </h2>
        <LoadState error={error} loading={loading && !catalogue} onRetry={reload} what="loan products" />
        {catalogue && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {catalogue.map((p) => (
              <ProductTile key={p.code} p={p} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProductTile({ p }: { p: LoanProduct }) {
  return (
    <Card className="flex min-w-0 flex-col p-5" data-testid="loan-product">
      <h3 className="text-h3 text-ink-900">{p.name}</h3>
      <p className="mt-1 text-small text-body-secondary">{p.tagline}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <dt className="text-small text-body-secondary">Interest from</dt>
          <dd className="text-h3 text-ink-900">{pct(p.rateFromBps)}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Up to</dt>
          <dd className="text-h3 text-ink-900">{lakhCrore(p.maxAmountPaise)}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Tenure</dt>
          <dd className="text-body text-ink-900">{p.tenureText}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Processing fee</dt>
          <dd className="text-body text-ink-900">{p.feeText}</dd>
        </div>
      </dl>
      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <Button asChild variant="secondary" size="sm">
          <Link href={`/loans/emi?product=${p.code}`}>Calculate EMI</Link>
        </Button>
        <Button asChild size="sm">
          <Link href={`/loans/apply?product=${p.code}`}>Apply</Link>
        </Button>
      </div>
    </Card>
  );
}

function LoanTile({ loan }: { loan: LoanSummary }) {
  const { comfort } = useBanking();
  return (
    <Card className="min-w-0 space-y-2 p-5" data-testid="loan-tile">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-h3 text-ink-900">{loan.productName}</h3>
        <span className="text-body font-semibold text-ink-900">{pct(loan.rateBps)}</span>
      </div>
      <p className="text-small text-body-secondary">
        Left to pay <Money paise={loan.outstandingPrincipalPaise} whole className="font-semibold text-ink-900" /> of <Money paise={loan.principalPaise} whole />
      </p>
      <ProgressBar value={loan.paidPercent} label={`${loan.productName} repaid`} tone="loans" />
      <p className="text-small text-body-secondary">
        {loan.paidPercent}% paid
        {loan.nextEmiDate && (
          <>
            {" "}
            · next EMI <Money paise={loan.emiPaise} whole /> on {shortDate(loan.nextEmiDate)}
          </>
        )}
      </p>
      {loan.overdue && <TonePill tone="failed" label={comfort ? "An EMI wasn’t taken — we’ll try again" : "Overdue"} />}
      <Link href={`/loans/${loan.id}`} className="inline-block pt-1 text-small font-semibold text-royal-blue hover:underline">
        Loan details ›
      </Link>
    </Card>
  );
}
