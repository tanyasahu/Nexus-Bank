"use client";

import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { Async, Card, DataTable, Dl, KpiTile, RequirePerms, StatusChip, linkCls, useAsync, type Tone } from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { formatDateOnly, formatMoney, formatRate, sentence } from "@/components/admin/format";

export default function LoanDetailPage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["loans.view"]}>
      <Detail id={params.id} />
    </RequirePerms>
  );
}

const INST_TONE: Record<string, Tone> = { PAID: "ok", OVERDUE: "fail", SCHEDULED: "neutral" };

function Detail({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.loan(id), [id]);
  return (
    <Async state={state}>
      {(l) => (
        <>
          <div className="text-[13px]"><Link href="/admin/loans?tab=loans" className={linkCls}>← Loans</Link></div>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="m-0 text-[22px] font-semibold">{l.loanNumber}</h1>
                {l.overdue ? <StatusChip tone="fail">Overdue · {l.daysPastDue} days</StatusChip> : <StatusChip tone={l.status === "ACTIVE" ? "ok" : "neutral"}>{l.status === "ACTIVE" ? "Active" : "Closed"}</StatusChip>}
              </div>
              <p className="m-0 mt-1 text-[13px] text-admin-muted">
                {l.productName} · {l.tenureMonths} months · disbursed {formatDateOnly(l.disbursedOn)} ·{" "}
                {can("customers.view") ? <Link href={`/admin/customers/${l.customer.id}`} className={linkCls}>{l.customer.name}</Link> : l.customer.name}
                {l.closeReason ? ` · closed (${sentence(l.closeReason)})` : ""}
              </p>
            </div>
          </Card>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <KpiTile label="Principal" value={formatMoney(l.principalPaise)} />
            <KpiTile label="Outstanding" value={formatMoney(l.outstandingPrincipalPaise)} />
            <KpiTile label="EMI" value={formatMoney(l.emiPaise)} sub={`Due on day ${l.emiDay}`} />
            <KpiTile label="Rate" value={formatRate(l.rateBps)} />
          </div>
          <Card className="p-5">
            <Dl rows={[["Application", l.applicationReference], ["Processing fee", formatMoney(l.processingFeePaise)], ["Repayment account", l.repaymentAccountNumber], ["Next due", formatDateOnly(l.nextDueDate)], ["Overdue amount", formatMoney(l.overdueAmountPaise)]]} />
          </Card>
          <Card className="min-w-0">
            <h2 className="m-0 px-5 pb-2 pt-4 text-[15px] font-semibold">Instalments</h2>
            <DataTable
              label="Instalments"
              minWidth={760}
              rows={l.instalments}
              rowKey={(r) => String(r.seq)}
              columns={[
                { key: "s", header: "No.", render: (r) => r.seq },
                { key: "d", header: "Due", render: (r) => formatDateOnly(r.dueDate) },
                { key: "e", header: "EMI", align: "right", render: (r) => formatMoney(r.emiPaise) },
                { key: "p", header: "Principal", align: "right", render: (r) => formatMoney(r.principalPaise) },
                { key: "i", header: "Interest", align: "right", render: (r) => formatMoney(r.interestPaise) },
                { key: "st", header: "Status", render: (r) => <StatusChip tone={INST_TONE[r.status] ?? "neutral"}>{sentence(r.status)}</StatusChip> },
                { key: "po", header: "Paid on", render: (r) => formatDateOnly(r.paidOn) },
              ]}
            />
          </Card>
          <Card className="min-w-0">
            <h2 className="m-0 px-5 pb-2 pt-4 text-[15px] font-semibold">Repayment attempts</h2>
            <DataTable
              label="Repayment attempts"
              minWidth={700}
              rows={l.repayments}
              rowKey={(r) => r.id}
              empty="No repayment attempts yet."
              columns={[
                { key: "d", header: "Date", render: (r) => formatDateOnly(r.attemptedOn) },
                { key: "k", header: "Type", render: (r) => sentence(r.kind) },
                { key: "a", header: "Amount", align: "right", render: (r) => formatMoney(r.amountPaise) },
                { key: "s", header: "Result", render: (r) => <StatusChip tone={r.status === "SUCCESS" ? "ok" : "fail"}>{r.status === "SUCCESS" ? "Success" : "Failed"}</StatusChip> },
                { key: "f", header: "Reason", render: (r) => (r.status === "FAILED" ? r.failureText ?? r.failureCode ?? "—" : "—") },
              ]}
            />
          </Card>
        </>
      )}
    </Async>
  );
}
