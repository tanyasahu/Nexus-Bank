"use client";

import Link from "next/link";
import { PiggyBank } from "lucide-react";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DepositsHeader, depositSubline, progressText } from "@/components/products/deposits-nav";
import { LoadState, ProgressBar, StatTile, TonePill, depositStatusText, longDate, pct, useLoad } from "@/components/products/ui";

export default function DepositsPage() {
  const { comfort } = useBanking();
  const { data: list, error, loading, reload } = useLoad(() => products.deposits.list(), []);

  return (
    <div className="space-y-6">
      <div>
        <DepositsHeader tab="list" list={list} />
        <LoadState error={error} loading={loading && !list} onRetry={reload} what="your deposits" />
      </div>
      {list && (
        <>
          <section aria-label="Deposits summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Principal invested" testId="principal-invested">
              <Money paise={list.summary.principalInvestedPaise} whole />
            </StatTile>
            <StatTile label="Maturity value">
              <Money paise={list.summary.maturityValuePaise} whole />
            </StatTile>
            <StatTile label="Average rate">{list.items.length ? pct(list.summary.averageRateBps) : "—"}</StatTile>
            <StatTile label="Next maturity">{list.summary.nextMaturityDate ? longDate(list.summary.nextMaturityDate) : "—"}</StatTile>
          </section>

          {list.items.length === 0 ? (
            <Card className="flex max-w-2xl flex-col items-start gap-3 p-6">
              <PiggyBank className="h-8 w-8 text-module-deposits" aria-hidden />
              <h2 className="text-h3 text-ink-900">You have no deposits yet</h2>
              <p className="text-body text-ink-700">Fixed deposits from 7 days to 10 years, a Tax Saver FD, or a monthly Recurring Deposit.</p>
              <Button asChild>
                <Link href="/deposits/new">Open a deposit</Link>
              </Button>
            </Card>
          ) : (
            <Card className="p-2 sm:p-4">
              <table className="hidden w-full text-small lg:table" data-testid="deposits-table">
                <thead>
                  <tr className="border-b border-border text-left text-body-secondary">
                    <th scope="col" className="px-2 py-2 font-medium">Deposit</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Principal</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Rate</th>
                    <th scope="col" className="px-2 py-2 font-medium">Tenure &amp; progress</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Maturity</th>
                    <th scope="col" className="px-2 py-2">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((d) => (
                    <tr key={d.id} className="border-b border-border align-top last:border-0" data-testid="deposit-row">
                      <td className="px-2 py-3">
                        <p className="font-medium text-ink-900">{d.productName}</p>
                        <p className="text-body-secondary">{depositSubline(d)}</p>
                        {d.status !== "ACTIVE" && (
                          <span className="mt-1 inline-block">
                            <TonePill {...depositStatusText(d.status, comfort)} />
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-3 text-right text-ink-900 whitespace-nowrap">
                        <Money paise={d.principalPaise} whole />
                      </td>
                      <td className="px-2 py-3 text-right text-ink-900">{pct(d.rateBps)}</td>
                      <td className="w-48 px-2 py-3">
                        <p className="mb-1 text-ink-900">{progressText(d.progress)}</p>
                        <ProgressBar value={(d.progress.done / Math.max(1, d.progress.total)) * 100} label={`${d.productName} progress`} tone="deposits" />
                      </td>
                      <td className="px-2 py-3 text-right whitespace-nowrap">
                        <p className="font-semibold text-ink-900">
                          <Money paise={d.projectedMaturityPaise} whole />
                        </p>
                        <p className="text-body-secondary">{longDate(d.maturityDate)}</p>
                      </td>
                      <td className="px-2 py-3 text-right">
                        <Link href={`/deposits/${d.id}`} className="font-semibold text-royal-blue hover:underline">
                          Details
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="divide-y divide-border lg:hidden">
                {list.items.map((d) => (
                  <li key={d.id} className="space-y-2 px-2 py-3" data-testid="deposit-row-mobile">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-body font-medium text-ink-900">{d.productName}</p>
                        <p className="text-small text-body-secondary break-words">{depositSubline(d)}</p>
                      </div>
                      <p className="shrink-0 text-body font-semibold text-ink-900">
                        <Money paise={d.principalPaise} whole />
                      </p>
                    </div>
                    <p className="text-small text-body-secondary">
                      {pct(d.rateBps)} · {progressText(d.progress)} · matures {longDate(d.maturityDate)} at <Money paise={d.projectedMaturityPaise} whole />
                    </p>
                    <ProgressBar value={(d.progress.done / Math.max(1, d.progress.total)) * 100} label={`${d.productName} progress`} tone="deposits" />
                    <div className="flex items-center justify-between gap-2">
                      {d.status !== "ACTIVE" ? <TonePill {...depositStatusText(d.status, comfort)} /> : <span />}
                      <Link href={`/deposits/${d.id}`} className="text-small font-semibold text-royal-blue hover:underline">
                        Details ›
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <CallUsNote text="Questions about your deposits? Call us" />
        </>
      )}
    </div>
  );
}
