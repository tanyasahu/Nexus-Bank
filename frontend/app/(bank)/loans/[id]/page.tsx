"use client";

import Link from "next/link";
import { formatINR } from "@/lib/money";
import { products, type LoanScheduleRow } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SummaryRows } from "@/components/payments/shared";
import { LoansHeader } from "@/components/products/loans-nav";
import { LoadState, ProgressBar, StatTile, TonePill, instalmentStatusText, longDate, pct, useLoad } from "@/components/products/ui";

export default function LoanDetailsPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: loan, error, loading, reload } = useLoad(() => products.loans.get(params.id), [params.id]);
  const { data: schedule, error: scheduleError, loading: scheduleLoading, reload: reloadSchedule } = useLoad(
    () => products.loans.schedule(params.id),
    [params.id],
  );

  return (
    <div>
      <LoansHeader tab="details" loanId={params.id} />
      <LoadState error={error} loading={loading && !loan} onRetry={reload} what="your loan" />
      {loan && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-h2 text-ink-900">{loan.productName}</h2>
              <p className="font-mono text-small text-body-secondary break-all">{loan.loanNumber}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {loan.status === "CLOSED" ? (
                <TonePill tone="neutral" label={loan.closeReason === "FORECLOSED" ? "Closed early (foreclosed)" : "Closed — fully repaid"} testId="loan-status" />
              ) : (
                <TonePill tone="success" label="Active" testId="loan-status" />
              )}
              {loan.overdue && <TonePill tone="failed" label={comfort ? "An EMI wasn’t taken — we’ll try again" : "Overdue"} />}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Outstanding" testId="loan-outstanding">
              <Money paise={loan.outstandingPrincipalPaise} />
            </StatTile>
            <StatTile label="Paid">{loan.paidPercent}%</StatTile>
            <StatTile label="Next EMI">
              {loan.nextEmiDate ? (
                <>
                  <Money paise={loan.emiPaise} whole />
                  <span className="block text-small font-normal text-body-secondary">on {longDate(loan.nextEmiDate)}</span>
                </>
              ) : (
                "—"
              )}
            </StatTile>
            <StatTile label="Rate">{pct(loan.rateBps)} p.a.</StatTile>
          </div>

          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 space-y-3 p-5">
              <h3 className="text-h3 text-ink-900">Loan details</h3>
              <div className="space-y-1">
                <p className="text-small text-body-secondary">
                  {loan.instalmentsPaid} of {loan.tenureMonths} EMIs paid
                </p>
                <ProgressBar value={(loan.instalmentsPaid / Math.max(1, loan.tenureMonths)) * 100} label="Tenure progress" tone="loans" />
              </div>
              <SummaryRows
                rows={[
                  ["Loan number", loan.loanNumber],
                  ["Principal", formatINR(loan.principalPaise)],
                  ["Interest rate", `${pct(loan.rateBps)} p.a. (fixed)`],
                  ["Monthly EMI", formatINR(loan.emiPaise)],
                  ["Total interest", formatINR(loan.totalInterestPaise)],
                  ["Processing fee", formatINR(loan.processingFeePaise)],
                  ["Disbursed on", longDate(loan.disbursedOn)],
                  ["Paid into / EMIs from", loan.repaymentAccount.accountNumberMasked],
                  ["Application", loan.applicationReference],
                  ...(loan.closedOn ? ([["Closed on", longDate(loan.closedOn)]] as [string, string][]) : []),
                ]}
              />
            </Card>
            <aside className="space-y-4">
              {loan.status === "ACTIVE" && (
                <Card className="space-y-3 p-5">
                  <h3 className="text-h3 text-ink-900">Close the loan early</h3>
                  <p className="text-small text-body-secondary">Pay off the whole loan today. No foreclosure fee. Part-prepayment isn’t available.</p>
                  <Button asChild variant="secondary">
                    <Link href={`/loans/${loan.id}/foreclose`}>Foreclose loan</Link>
                  </Button>
                </Card>
              )}
              <Button asChild variant="secondary" className="w-full">
                <Link href={`/loans/${loan.id}/payments`}>Payment history</Link>
              </Button>
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
                EMIs are taken automatically on the due date. If one doesn’t go, we try again each day. No penalty is charged in the sandbox.
              </p>
              <CallUsNote text="Questions about your loan? Call us" />
            </aside>
          </div>

          <Card className="p-5">
            <h3 className="mb-2 text-h3 text-ink-900">Repayment schedule</h3>
            <LoadState error={scheduleError} loading={scheduleLoading && !schedule} onRetry={reloadSchedule} what="the schedule" />
            {schedule && <Schedule rows={schedule.rows} comfort={comfort} />}
          </Card>
        </div>
      )}
    </div>
  );
}

function Schedule({ rows, comfort }: { rows: LoanScheduleRow[]; comfort: boolean }) {
  return (
    <>
      <table className="hidden w-full text-small md:table" data-testid="loan-schedule">
        <thead>
          <tr className="border-b border-border text-left text-body-secondary">
            <th scope="col" className="py-2 pr-2 font-medium">Month</th>
            <th scope="col" className="py-2 pr-2 font-medium">Due date</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">EMI</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Principal</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Interest</th>
            <th scope="col" className="py-2 pr-2 text-right font-medium">Balance</th>
            <th scope="col" className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.seq} className="border-b border-border last:border-0">
              <td className="py-2 pr-2">{r.seq}</td>
              <td className="py-2 pr-2 whitespace-nowrap">{longDate(r.dueDate)}</td>
              <td className="py-2 pr-2 text-right tabular">{formatINR(r.emiPaise, { symbol: false })}</td>
              <td className="py-2 pr-2 text-right tabular">{formatINR(r.principalPaise, { symbol: false })}</td>
              <td className="py-2 pr-2 text-right tabular">{formatINR(r.interestPaise, { symbol: false })}</td>
              <td className="py-2 pr-2 text-right tabular">{formatINR(r.closingPrincipalPaise, { symbol: false })}</td>
              <td className="py-2">
                <TonePill {...instalmentStatusText(r.status, comfort)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-border md:hidden">
        {rows.map((r) => (
          <li key={r.seq} className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-body font-medium text-ink-900">
                EMI {r.seq} · {longDate(r.dueDate)}
              </p>
              <p className="text-small text-body-secondary break-words">
                Principal {formatINR(r.principalPaise)} · Interest {formatINR(r.interestPaise)} · Balance {formatINR(r.closingPrincipalPaise)}
              </p>
            </div>
            <div className="shrink-0 space-y-1 text-right">
              <p className="text-body font-semibold text-ink-900">{formatINR(r.emiPaise)}</p>
              <TonePill {...instalmentStatusText(r.status, comfort)} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
