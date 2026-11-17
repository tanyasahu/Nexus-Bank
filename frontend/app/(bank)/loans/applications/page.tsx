"use client";

import Link from "next/link";
import { formatDate } from "@/lib/money";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoansHeader } from "@/components/products/loans-nav";
import { LoadState, TonePill, applicationAmount, applicationStatusText, useLoad } from "@/components/products/ui";

/** Track application: every loan and card application, newest first (TD §5.3). */
export default function ApplicationsPage() {
  const { comfort } = useBanking();
  const { data: apps, error, loading, reload } = useLoad(() => products.applications.list(), []);

  return (
    <div>
      <LoansHeader tab="applications" />
      <LoadState error={error} loading={loading && !apps} onRetry={reload} what="your applications" />
      {apps && apps.length === 0 && (
        <Card className="max-w-2xl space-y-3 p-6">
          <h2 className="text-h3 text-ink-900">No applications yet</h2>
          <p className="text-body text-ink-700">Loan and credit card applications you make will show up here.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/loans/apply">Apply for a loan</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/cards/apply">Apply for a credit card</Link>
            </Button>
          </div>
        </Card>
      )}
      {apps && apps.length > 0 && (
        <Card className="p-2 sm:p-4">
          <table className="hidden w-full text-small md:table">
            <thead>
              <tr className="border-b border-border text-left text-body-secondary">
                <th scope="col" className="px-2 py-2 font-medium">Reference</th>
                <th scope="col" className="px-2 py-2 font-medium">Product</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Amount / limit</th>
                <th scope="col" className="px-2 py-2 font-medium">Submitted</th>
                <th scope="col" className="px-2 py-2 font-medium">Status</th>
                <th scope="col" className="px-2 py-2">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id} className="border-b border-border last:border-0" data-testid="application-row">
                  <td className="px-2 py-3 font-mono text-ink-900">{a.reference}</td>
                  <td className="px-2 py-3 text-ink-900">{a.productName}</td>
                  <td className="px-2 py-3 text-right text-ink-900 whitespace-nowrap">{applicationAmount(a)}</td>
                  <td className="px-2 py-3 text-ink-700 whitespace-nowrap">{formatDate(a.submittedAt)}</td>
                  <td className="px-2 py-3">
                    <TonePill {...applicationStatusText(a.status, comfort)} />
                  </td>
                  <td className="px-2 py-3 text-right">
                    <Link href={`/loans/applications/${a.id}`} className="font-semibold text-royal-blue hover:underline">
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-border md:hidden">
            {apps.map((a) => (
              <li key={a.id} className="py-3" data-testid="application-row-mobile">
                <Link href={`/loans/applications/${a.id}`} className="block space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 text-body font-medium text-ink-900 break-words">{a.productName}</span>
                    <span className="shrink-0 text-body font-semibold text-ink-900">{applicationAmount(a)}</span>
                  </div>
                  <p className="font-mono text-small text-body-secondary break-all">{a.reference}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <TonePill {...applicationStatusText(a.status, comfort)} />
                    <span className="text-small text-body-secondary">{formatDate(a.submittedAt)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
