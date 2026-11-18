"use client";

import Link from "next/link";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatINR } from "@/lib/money";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SummaryRows } from "@/components/payments/shared";
import { LoansHeader } from "@/components/products/loans-nav";
import { LoadState, TIMELINE_LABEL, TonePill, applicationAmount, applicationStatusText, pct, useLoad } from "@/components/products/ui";

/** DERIVED screen (TD §12): application timeline. Pre-approved loans show Approved → Disbursed only. */
export default function ApplicationDetailPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: app, error, loading, reload } = useLoad(() => products.applications.get(params.id), [params.id]);

  return (
    <div>
      <LoansHeader tab="applications" />
      <LoadState error={error} loading={loading && !app} onRetry={reload} what="the application" />
      {app && (
        <div className="grid max-w-5xl gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="min-w-0 space-y-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-h2 text-ink-900">{app.productName}</h2>
                <p className="font-mono text-small text-body-secondary break-all" data-testid="application-reference">
                  {app.reference}
                </p>
              </div>
              <TonePill {...applicationStatusText(app.status, comfort)} testId="application-status" />
            </div>

            <ol className="space-y-0" aria-label="Application timeline" data-testid="application-timeline">
              {app.timeline.map((t, i) => {
                const declined = t.status === "DECLINED";
                const last = i === app.timeline.length - 1;
                return (
                  <li key={`${t.status}-${i}`} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span
                        className={cn("flex h-7 w-7 items-center justify-center rounded-full text-white", declined ? "bg-error" : "bg-teal")}
                        aria-hidden
                      >
                        {declined ? <X className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                      </span>
                      {!last && <span className="w-px flex-1 bg-border" aria-hidden />}
                    </div>
                    <div className={cn("min-w-0", !last && "pb-5")}>
                      <p className="text-body font-medium text-ink-900">{TIMELINE_LABEL[t.status]}</p>
                      <p className="text-small text-body-secondary">{formatDate(t.at, true)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>

            {app.customerMessage && (
              <p role="status" className="rounded-control border border-border bg-canvas p-3 text-body text-ink-900">
                {app.customerMessage}
              </p>
            )}
            {(app.status === "SUBMITTED" || app.status === "UNDER_REVIEW") && (
              <p className="text-small text-body-secondary">Our team is reviewing your application. We’ll send you an alert when it’s decided.</p>
            )}

            <div className="flex flex-wrap gap-3">
              {app.loanId && (
                <Button asChild>
                  <Link href={`/loans/${app.loanId}`}>See your loan</Link>
                </Button>
              )}
              {app.cardId && (
                <Button asChild>
                  <Link href={`/cards/${app.cardId}`}>See your card</Link>
                </Button>
              )}
              <Button asChild variant="secondary">
                <Link href="/loans/applications">All applications</Link>
              </Button>
            </div>
          </Card>
          <aside className="space-y-4">
            <Card className="p-5">
              <h2 className="mb-2 text-h3 text-ink-900">Details</h2>
              <SummaryRows
                rows={[
                  ["Type", app.type === "LOAN" ? (app.channel === "PRE_APPROVED" ? "Pre-approved loan" : "Loan") : "Credit card"],
                  [app.type === "LOAN" ? "Amount" : "Limit", applicationAmount(app)],
                  ...(app.tenureMonths !== null ? ([["Tenure", `${app.tenureMonths} months`]] as [string, string][]) : []),
                  ...(app.rateBps !== null ? ([["Rate", `${pct(app.rateBps)} p.a.`]] as [string, string][]) : []),
                  ...(app.emiPaise !== null ? ([["EMI", formatINR(app.emiPaise, { whole: true })]] as [string, string][]) : []),
                  ["Submitted", formatDate(app.submittedAt)],
                ]}
              />
            </Card>
            <CallUsNote text="Questions about your application? Call us" />
          </aside>
        </div>
      )}
    </div>
  );
}
