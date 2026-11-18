"use client";

import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { Async, Card, DataTable, Dl, KpiTile, RequirePerms, StatusChip, linkCls, useAsync, type Tone } from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { DEPOSIT_LABEL, formatDateOnly, formatMoney, formatRate, sentence } from "@/components/admin/format";

export default function DepositDetailPage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["deposits.view"]}>
      <Detail id={params.id} />
    </RequirePerms>
  );
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "ok" },
  MATURED: { label: "Matured", tone: "neutral" },
  CLOSED_PREMATURE: { label: "Closed early", tone: "warn" },
};

function Detail({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.deposit(id), [id]);
  return (
    <Async state={state}>
      {(d) => (
        <>
          <div className="text-[13px]"><Link href="/admin/deposits" className={linkCls}>← Deposits</Link></div>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="m-0 text-[22px] font-semibold">{d.depositNumber}</h1>
                <StatusChip tone={STATUS[d.status].tone}>{STATUS[d.status].label}</StatusChip>
              </div>
              <p className="m-0 mt-1 text-[13px] text-admin-muted">
                {DEPOSIT_LABEL[d.product]} · opened {formatDateOnly(d.openedOn)} · matures {formatDateOnly(d.maturityDate)} ·{" "}
                {can("customers.view") ? <Link href={`/admin/customers/${d.customer.id}`} className={linkCls}>{d.customer.name}</Link> : d.customer.name}
              </p>
            </div>
          </Card>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <KpiTile label="Paid in" value={formatMoney(d.paidInPaise)} />
            <KpiTile label="Rate" value={formatRate(d.rateBps)} />
            <KpiTile label="Projected maturity" value={formatMoney(d.projectedMaturityPaise)} />
            <KpiTile label="Accrued interest" value={formatMoney(d.accruedInterestPaise)} />
          </div>
          <Card className="p-5">
            <Dl
              rows={[
                ["Payout", d.payout === "QUARTERLY" ? "Quarterly" : "Cumulative"],
                ["Linked account", d.linkedAccountNumber],
                ["Tenure", `${d.tenureMonths} months${d.tenureExtraDays ? ` ${d.tenureExtraDays} days` : ""}`],
                ["Interest credited", formatMoney(d.interestCreditedPaise)],
                ["Interest paid out", formatMoney(d.interestPaidOutPaise)],
                ...(d.closedOn ? ([["Closed on", formatDateOnly(d.closedOn)], ["Closing payout", formatMoney(d.closingPayoutPaise)]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {d.instalments.length > 0 ? (
            <Card className="min-w-0">
              <h2 className="m-0 px-5 pb-2 pt-4 text-[15px] font-semibold">Instalments</h2>
              <DataTable
                label="Instalments"
                minWidth={600}
                rows={d.instalments}
                rowKey={(r) => String(r.seq)}
                columns={[
                  { key: "s", header: "No.", render: (r) => r.seq },
                  { key: "d", header: "Due", render: (r) => formatDateOnly(r.dueDate) },
                  { key: "a", header: "Amount", align: "right", render: (r) => formatMoney(r.amountPaise) },
                  { key: "st", header: "Status", render: (r) => <StatusChip tone={r.status === "PAID" ? "ok" : r.status === "OVERDUE" ? "fail" : "neutral"}>{sentence(r.status)}</StatusChip> },
                  { key: "p", header: "Paid on", render: (r) => formatDateOnly(r.paidOn) },
                ]}
              />
            </Card>
          ) : null}
        </>
      )}
    </Async>
  );
}
