"use client";

import Link from "next/link";
import { formatINR } from "@/lib/money";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money } from "@/components/banking/ui";
import { ActivityTable } from "@/components/banking/activity-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SummaryRows } from "@/components/payments/shared";
import { DepositsHeader, PAYOUT_LABEL, progressText } from "@/components/products/deposits-nav";
import { LoadState, ProgressBar, StatTile, TonePill, depositStatusText, instalmentStatusText, longDate, pct, useLoad } from "@/components/products/ui";

export default function DepositDetailsPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: d, error, loading, reload } = useLoad(() => products.deposits.get(params.id), [params.id]);
  const isRd = d?.product === "RECURRING";

  return (
    <div>
      <DepositsHeader tab="details" depositId={params.id} />
      <LoadState error={error} loading={loading && !d} onRetry={reload} what="your deposit" />
      {d && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-h2 text-ink-900">{d.productName}</h2>
              <p className="font-mono text-small text-body-secondary break-all">{isRd ? `RD ${d.depositNumber}` : d.depositNumber}</p>
            </div>
            <TonePill {...depositStatusText(d.status, comfort)} testId="deposit-status" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label={isRd ? "Paid in so far" : "Principal"}>
              <Money paise={isRd ? d.paidInPaise : d.principalPaise} whole />
            </StatTile>
            <StatTile label="Rate">{pct(d.rateBps)} p.a.</StatTile>
            <StatTile label={d.payout === "QUARTERLY" && !isRd ? "Paid back at maturity" : "Maturity value"}>
              <Money paise={d.projectedMaturityPaise} whole />
            </StatTile>
            <StatTile label="Matures on">{longDate(d.maturityDate)}</StatTile>
          </div>

          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 space-y-3 p-5">
              <h3 className="text-h3 text-ink-900">Deposit details</h3>
              <div className="space-y-1">
                <p className="text-small text-body-secondary">{progressText(d.progress)}</p>
                <ProgressBar value={(d.progress.done / Math.max(1, d.progress.total)) * 100} label="Tenure progress" tone="deposits" />
              </div>
              <SummaryRows
                rows={[
                  ["Deposit number", d.depositNumber],
                  ["Type", isRd ? "Recurring Deposit" : `${d.productName} · ${PAYOUT_LABEL[d.payout]}`],
                  ...(d.instalmentPaise !== null ? ([["Monthly instalment", formatINR(d.instalmentPaise)]] as [string, string][]) : []),
                  [isRd ? "Planned principal" : "Principal", formatINR(d.principalPaise)],
                  ["Paid in", formatINR(d.paidInPaise)],
                  ["Interest rate", `${pct(d.rateBps)} p.a.`],
                  ["Opened on", longDate(d.openedOn)],
                  ["Matures on", longDate(d.maturityDate)],
                  ["Interest added to the deposit", formatINR(d.interestCreditedPaise)],
                  ["Interest paid to your account", formatINR(d.interestPaidOutPaise)],
                  ["Interest earned, not yet added", formatINR(d.accruedInterestPaise)],
                  ["Linked account", d.linkedAccount.accountNumberMasked],
                  ...(d.lockedUntil ? ([["Locked until", longDate(d.lockedUntil)]] as [string, string][]) : []),
                  ...(d.closedOn ? ([["Closed on", longDate(d.closedOn)]] as [string, string][]) : []),
                  ...(d.closingPayoutPaise !== null ? ([["Paid out", formatINR(d.closingPayoutPaise)]] as [string, string][]) : []),
                ]}
              />
            </Card>
            <aside className="space-y-4">
              {d.status === "ACTIVE" && (
                <Card className="space-y-3 p-5">
                  <h3 className="text-h3 text-ink-900">Premature withdrawal</h3>
                  {d.prematureAllowed ? (
                    <>
                      <p className="text-small text-body-secondary">Close the whole deposit before it matures. Interest is worked out again at 1% less.</p>
                      <Button asChild variant="secondary">
                        <Link href={`/deposits/${d.id}/withdraw`}>Withdraw early</Link>
                      </Button>
                    </>
                  ) : (
                    <p className="text-small text-ink-700" data-testid="withdraw-locked">
                      Not available{d.lockedUntil ? ` — locked until ${longDate(d.lockedUntil)}` : ""}.
                    </p>
                  )}
                </Card>
              )}
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
                At maturity the full amount is paid to your linked account automatically.
                {isRd ? " Instalments are taken automatically each month; a missed one is retried daily." : ""}
              </p>
              <CallUsNote text="Questions about your deposit? Call us" />
            </aside>
          </div>

          {d.instalments && d.instalments.length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 text-h3 text-ink-900">Instalments</h3>
              <ul className="divide-y divide-border" data-testid="rd-instalments">
                {d.instalments.map((i) => (
                  <li key={i.seq} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-body text-ink-900">
                      {i.seq}. {longDate(i.dueDate)}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-body text-ink-900">{formatINR(i.amountPaise)}</span>
                      <TonePill {...instalmentStatusText(i.status, comfort)} />
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-5">
            <h3 className="mb-2 text-h3 text-ink-900">Transactions</h3>
            {d.transactions.length === 0 ? (
              <p className="text-small text-body-secondary">No transactions yet.</p>
            ) : (
              <ActivityTable items={d.transactions} showBalance={false} />
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
