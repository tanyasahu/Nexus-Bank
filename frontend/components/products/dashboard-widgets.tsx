"use client";

import Link from "next/link";
import { products, type ProductsSummary } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { ProgressBar, TonePill, longDate, maskPan, pct, shortDate, useLoad } from "./ui";

/**
 * Dashboard widgets from GET /products/summary (TD §11): Loans, Credit card and
 * Deposits, with empty states (TD §12). A failure here never breaks the rest
 * of the dashboard.
 */
export function ProductWidgets() {
  const { data, error, loading, reload } = useLoad(() => products.summary(), []);
  if (error)
    return (
      <p role="alert" className="text-small text-error">
        Couldn’t load your loans, cards and deposits. {""}
        <button type="button" className="font-semibold underline" onClick={() => void reload()}>
          Try again
        </button>
      </p>
    );
  if (loading && !data)
    return (
      <p role="status" className="text-small text-body-secondary">
        Loading your loans, cards and deposits…
      </p>
    );
  if (!data) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <LoansWidget loans={data.loans} />
      <CreditCardWidget card={data.creditCard} />
      <DepositsWidget deposits={data.deposits} />
    </div>
  );
}

function Widget({ id, title, action, children }: { id: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-card border border-border bg-white p-5 shadow-e1" data-testid={id}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={id} className="text-h3 text-ink-900">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function LoansWidget({ loans }: { loans: ProductsSummary["loans"] }) {
  const { comfort } = useBanking();
  return (
    <Widget
      id="loans-widget"
      title="Loans"
      action={
        <Link href="/loans" className="text-small font-semibold text-royal-blue hover:underline">
          View all
        </Link>
      }
    >
      {loans.length === 0 ? (
        <div className="space-y-3">
          <p className="text-small text-body-secondary">You have no loans.</p>
          <Button asChild variant="secondary" size="sm">
            <Link href="/loans">Apply for a loan</Link>
          </Button>
        </div>
      ) : (
        <ul className="space-y-4">
          {loans.map((l) => (
            <li key={l.loanId} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Link href={`/loans/${l.loanId}`} className="text-body font-semibold text-ink-900 hover:underline">
                  {l.productName}
                </Link>
                <span className="text-small font-semibold text-ink-900">{pct(l.rateBps)}</span>
              </div>
              <p className="text-small text-body-secondary">
                Left to pay <Money paise={l.outstandingPrincipalPaise} whole className="font-semibold text-ink-900" /> of <Money paise={l.principalPaise} whole />
              </p>
              <ProgressBar value={l.paidPercent} label={`${l.productName} repaid`} tone="loans" />
              <p className="text-small text-body-secondary">
                {l.paidPercent}% paid
                {l.nextEmiPaise !== null && l.nextEmiDate && (
                  <>
                    {" "}
                    · next EMI <Money paise={l.nextEmiPaise} whole /> on {shortDate(l.nextEmiDate)}
                  </>
                )}
              </p>
              {l.overdue && <TonePill tone="failed" label={comfort ? "An EMI wasn’t taken — we’ll try again" : "Overdue"} />}
            </li>
          ))}
        </ul>
      )}
    </Widget>
  );
}

function CreditCardWidget({ card }: { card: ProductsSummary["creditCard"] }) {
  return (
    <Widget
      id="credit-card-widget"
      title="Credit card"
      action={
        card ? (
          <Link href={`/cards/${card.cardId}`} className="text-small font-semibold text-royal-blue hover:underline">
            Manage
          </Link>
        ) : undefined
      }
    >
      {!card ? (
        <div className="space-y-3">
          <p className="text-small text-body-secondary">You don’t have a credit card yet.</p>
          <Button asChild variant="secondary" size="sm">
            <Link href="/cards/apply">Apply for a credit card</Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-card bg-deep-navy p-4 text-white">
            <p className="text-overline tracking-wide">NEXUS SIGNATURE</p>
            <p className="mt-3 font-mono text-body tracking-[0.12em]">{maskPan(card.panLast4)}</p>
            <div className="mt-3 flex items-end justify-between gap-2 text-small">
              <span className="min-w-0 truncate font-semibold">{card.holderName}</span>
              <span>{card.expiry}</span>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-small text-body-secondary">To pay</dt>
              <dd className="text-h3 text-ink-900">
                <Money paise={card.toPayPaise} whole />
              </dd>
            </div>
            <div>
              <dt className="text-small text-body-secondary">Pay by</dt>
              <dd className="text-h3 text-ink-900">{card.payByDate ? shortDate(card.payByDate) : "—"}</dd>
            </div>
          </dl>
          {card.overdue && <TonePill tone="failed" label="Overdue" />}
          <Button asChild size="sm" className="w-full">
            <Link href={`/cards/${card.cardId}/pay`}>Pay card bill</Link>
          </Button>
        </div>
      )}
    </Widget>
  );
}

function DepositsWidget({ deposits }: { deposits: ProductsSummary["deposits"] }) {
  const count = deposits.fixedCount + deposits.recurringCount;
  return (
    <Widget
      id="deposits-widget"
      title="Deposits"
      action={
        <Link href="/deposits" className="text-small font-semibold text-royal-blue hover:underline">
          View all
        </Link>
      }
    >
      {count === 0 ? (
        <div className="space-y-3">
          <p className="text-small text-body-secondary">You have no deposits.</p>
          <Button asChild variant="secondary" size="sm">
            <Link href="/deposits/new">Open a deposit</Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-small text-body-secondary">
            {deposits.fixedCount} fixed · {deposits.recurringCount} recurring
          </p>
          <p className="text-h2 font-semibold text-ink-900">
            <Money paise={deposits.principalInvestedPaise} whole />
          </p>
          <p className="text-small text-body-secondary">
            Matures at <Money paise={deposits.maturityValuePaise} whole /> · {pct(deposits.averageRateBps)} average
          </p>
          {deposits.nextMaturityDate && <p className="text-small text-body-secondary">Next maturity {longDate(deposits.nextMaturityDate)}</p>}
        </div>
      )}
    </Widget>
  );
}
