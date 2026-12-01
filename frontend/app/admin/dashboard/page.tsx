"use client";

import { useEffect } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminDashboard } from "@/lib/admin-types";
import { Async, BarChart, Card, DataTable, EmptyState, KpiTile, LineChart, METHOD_COLOR, METHOD_LABEL, PageHeader, ProgressBar, RequirePerms, linkCls, useAsync } from "@/components/admin/ui";
import { formatClock, formatDateOnly, formatIst, formatMoney, formatNumber, monthLabel } from "@/components/admin/format";

export default function DashboardPage() {
  return (
    <RequirePerms any={["dashboard.view"]}>
      <Dashboard />
    </RequirePerms>
  );
}

function Dashboard() {
  const state = useAsync(() => adminApi.dashboard(), []);
  useEffect(() => {
    const t = setInterval(state.reload, 60_000);
    return () => clearInterval(t);
  }, [state.reload]);
  const d = state.data;
  return (
    <>
      <PageHeader
        title="Operations overview"
        subtitle={d ? `${formatDateOnly(d.businessDate)} · Data as of ${formatClock(d.generatedAt)} IST · refreshes every 60 s` : "Refreshes every 60 s"}
      />
      <Async state={state}>{(data) => <Body d={data} />}</Async>
    </>
  );
}

function Body({ d }: { d: AdminDashboard }) {
  const { customers, deposits, loans, payments, kyc, applications, admins, charts } = d;
  const none = !customers && !deposits && !loans && !payments && !kyc && !applications && !admins && !Object.values(charts).some(Boolean) && d.workQueues.length === 0;
  if (none) return <Card><EmptyState>No metrics are available for your role.</EmptyState></Card>;

  const restricted = customers ? customers.debitFrozen + customers.totalFrozen : 0;
  const openApps = applications ? (applications.loans?.open ?? 0) + (applications.cards?.open ?? 0) : 0;
  const failed7 = charts.failedByReason?.reduce((s, r) => s + r.count, 0) ?? 0;
  const slow = charts.successByMethod?.find((m) => m.count >= 10 && m.successRatePct !== null && m.successRatePct < 95);

  return (
    <>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        {customers && <KpiTile label="Total customers" value={formatNumber(customers.total)} sub={`${customers.newLast7Days} new in last 7 days`} />}
        {customers && <KpiTile label="Activated customers" value={formatNumber(customers.activated)} sub={`${restricted} restricted`} subTone={restricted > 0 ? "danger" : "muted"} />}
        {deposits && <KpiTile label="Total deposits" value={formatMoney(deposits.totalDepositsPaise)} sub={`of which term deposits ${formatMoney(deposits.termDepositsPaise)}`} />}
        {loans && <KpiTile label="Loan portfolio" value={formatMoney(loans.outstandingPrincipalPaise)} sub={`${loans.activeLoans} active loans · ${loans.overdueLoans} overdue`} />}
        {payments && <KpiTile label="Payments today" value={formatMoney(payments.todayValuePaise)} sub={`${payments.todayCount} payments`} />}
        {payments && (
          <KpiTile
            label="Payment success rate"
            value={payments.successRatePct === null ? "—" : `${payments.successRatePct}%`}
            sub={`${payments.failedToday} failed of ${payments.todayCount}`}
            subTone={payments.failedToday > 0 ? "danger" : "muted"}
          />
        )}
        {kyc && <KpiTile label="Pending KYC" value={kyc.pendingReview} sub={`${kyc.additionalInfo} awaiting customer info${kyc.oldestPendingHours !== null ? ` · oldest waiting ${kyc.oldestPendingHours} h` : ""}`} />}
        {applications && <KpiTile label="Pending applications" value={openApps} sub={applications.loans ? `${formatMoney(applications.loans.requestedPaise)} requested` : undefined} />}
        {admins && <KpiTile label="Admin users" value={admins.active} sub={`${admins.suspended} suspended`} />}
      </div>

      {(charts.paymentVolume || charts.successByMethod) && (
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
          {charts.paymentVolume && <VolumeCard v={charts.paymentVolume} />}
          {charts.successByMethod && (
            <Card className="flex flex-col gap-3.5 p-5">
              <h2 className="m-0 text-[16px] font-semibold">Success rate by method</h2>
              {charts.successByMethod.map((r) => {
                const low = r.successRatePct !== null && r.successRatePct < 99;
                return (
                  <div key={r.method} className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-[13px]">
                      <span className="font-medium">{METHOD_LABEL[r.method]}</span>
                      <span>
                        <b className="font-semibold" style={{ color: low ? "#8A4108" : "#0E6B4C" }}>{r.successRatePct === null ? "—" : `${r.successRatePct}%`}</b>{" "}
                        <span className="text-admin-muted">· {r.count} payments</span>
                      </span>
                    </div>
                    <ProgressBar pct={r.successRatePct ?? 0} color={low ? "#F2A33A" : "#16B8A6"} label={`${METHOD_LABEL[r.method]} success rate`} />
                  </div>
                );
              })}
              {slow && <div className="rounded-lg bg-admin-warn-bg px-3 py-2.5 text-[12px] text-admin-warn-fg">{METHOD_LABEL[slow.method]} success rate is below 95% over the last 7 days.</div>}
            </Card>
          )}
        </div>
      )}

      {(charts.recentFailed || d.workQueues.length > 0) && (
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
          {charts.recentFailed && (
            <Card className="col-span-full flex min-w-0 flex-col lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <h2 className="m-0 text-[16px] font-semibold">Failed payments</h2>
                  <span className="rounded-full bg-admin-danger px-2 py-0.5 text-[12px] font-bold text-white">{failed7} in 7 days</span>
                </div>
                <Link href="/admin/transactions?view=payments&status=FAILED" className={`${linkCls} text-[13px]`}>View all failed payments →</Link>
              </div>
              <DataTable
                label="Recent failed payments"
                minWidth={720}
                rows={charts.recentFailed}
                rowKey={(r) => r.id}
                empty="No failed payments."
                columns={[
                  { key: "ref", header: "Payment", render: (r) => (<><Link href={`/admin/transactions?view=payments&open=${r.id}`} className={linkCls}>{r.reference}</Link><div className="text-[11px] text-admin-muted">{formatIst(r.createdAt)}</div></>) },
                  { key: "cust", header: "Customer", render: (r) => (<><div className="font-medium">{r.customer.name}</div><div className="text-[11px] text-admin-muted">{r.customer.customerNumber ?? "—"}</div></>) },
                  { key: "method", header: "Method", render: (r) => r.method },
                  { key: "reason", header: "Reason", render: (r) => r.reason ?? r.failureCode ?? "—" },
                  { key: "amt", header: "Amount", align: "right", render: (r) => <span className="font-semibold">{formatMoney(r.amountPaise)}</span> },
                ]}
              />
            </Card>
          )}
          {d.workQueues.length > 0 && (
            <Card className="flex flex-col gap-3 p-5">
              <h2 className="m-0 text-[16px] font-semibold">Work queues</h2>
              {d.workQueues.map((q) => (
                <Link key={q.key} href={q.href} className="flex items-center justify-between rounded-[10px] border border-admin-border px-3.5 py-3 text-admin-ink no-underline hover:bg-admin-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue">
                  <span className="flex flex-col gap-0.5">
                    <b className="text-[14px] font-semibold">{q.name}</b>
                    <span className="text-[12px] text-admin-muted">{q.subline}</span>
                  </span>
                  <span className="text-[20px] font-semibold">{q.count}</span>
                </Link>
              ))}
            </Card>
          )}
        </div>
      )}

      {(charts.newCustomers || charts.income || charts.failedByReason) && (
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
          {charts.newCustomers && (
            <Card className="flex flex-col gap-3 p-5">
              <div className="flex items-baseline justify-between"><h2 className="m-0 text-[16px] font-semibold">New customers per month</h2><span className="text-[12px] text-admin-muted">Current month to date</span></div>
              <BarChart
                label={`New customers per month: ${charts.newCustomers.months.map((m) => `${monthLabel(m.month)} ${m.count}`).join(", ")}`}
                bars={charts.newCustomers.months.map((m, i, a) => ({ label: m.partial ? `${monthLabel(m.month)} MTD` : monthLabel(m.month), value: m.count, partial: m.partial, highlight: i === a.length - 2 }))}
              />
            </Card>
          )}
          {charts.income && (
            <Card className="flex flex-col gap-3 p-5">
              <div className="flex items-baseline justify-between"><h2 className="m-0 text-[16px] font-semibold">Income · MTD</h2></div>
              <span className="text-[28px] font-semibold tracking-[-0.01em]">{formatMoney(charts.income.totalPaise)}</span>
              <div className="flex flex-col gap-2.5 text-[13px]">
                {[
                  ["Fees & charges", charts.income.feesPaise, "#315CF5"],
                  ["Loan interest", charts.income.loanInterestPaise, "#101B35"],
                ].map(([label, v, color]) => (
                  <div key={label as string} className="flex items-center gap-2.5">
                    <span className="w-[120px]">{label}</span>
                    <div className="flex-1"><ProgressBar pct={charts.income!.totalPaise ? ((v as number) / charts.income!.totalPaise) * 100 : 0} color={color as string} height={8} label={`${label} share of income`} /></div>
                    <b className="min-w-[72px] text-right font-semibold">{formatMoney(v as number)}</b>
                  </div>
                ))}
              </div>
            </Card>
          )}
          {charts.failedByReason && (
            <Card className="flex flex-col gap-2.5 p-5">
              <div className="flex items-baseline justify-between"><h2 className="m-0 text-[16px] font-semibold">Failed payments by reason</h2><span className="text-[12px] text-admin-muted">Last 7 days</span></div>
              {charts.failedByReason.length === 0 ? <p className="m-0 text-[13px] text-admin-muted">No failed payments in the last 7 days.</p> : (
                <ul className="m-0 flex list-none flex-col p-0 text-[13px]">
                  {charts.failedByReason.map((r) => (
                    <li key={r.label} className="flex justify-between border-b border-admin-divider py-2 last:border-0"><span>{r.label}</span><b className="font-semibold">{r.count}</b></li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function VolumeCard({ v }: { v: NonNullable<AdminDashboard["charts"]["paymentVolume"]> }) {
  const totals = v.series.map((s) => ({ m: s.method, t: s.valuePaise.reduce((a, b) => a + b, 0) }));
  const top = totals.reduce((a, b) => (b.t > a.t ? b : a), totals[0]);
  const label = top && top.t > 0 ? `Daily payment volume by method for the last 7 days; ${METHOD_LABEL[top.m]} is the busiest at ${formatMoney(top.t)} in total` : "Daily payment volume by method for the last 7 days; no payments in the period";
  return (
    <Card className="col-span-full flex flex-col gap-3 p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="m-0 text-[16px] font-semibold">Payment volume by method</h2><span className="text-[12px] text-admin-muted">Last 7 days · ₹</span></div>
        <ul className="m-0 flex list-none gap-3.5 p-0 text-[12px]">
          {Object.keys(METHOD_LABEL).map((m) => (<li key={m} className="flex items-center gap-1.5"><span className="h-[3px] w-2.5" style={{ background: METHOD_COLOR[m] }} />{METHOD_LABEL[m]}</li>))}
        </ul>
      </div>
      <LineChart days={v.days} series={v.series} label={label} />
    </Card>
  );
}
