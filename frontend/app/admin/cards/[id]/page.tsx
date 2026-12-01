"use client";

import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { Async, Card, DataTable, Dl, KpiTile, RequirePerms, StatusChip, linkCls, useAsync } from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { formatDateOnly, formatIst, formatMoney } from "@/components/admin/format";

export default function CardDetailPage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["cards.view"]}>
      <Detail id={params.id} />
    </RequirePerms>
  );
}

const tone = (s: string) => (s === "ACTIVE" ? "ok" : s === "LOCKED" ? "warn" : "fail");
const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const onOff = (b: boolean) => (b ? "On" : "Off");

function Detail({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.card(id), [id]);
  return (
    <Async state={state}>
      {(c) => (
        <>
          <div className="text-[13px]"><Link href="/admin/cards" className={linkCls}>← Cards</Link></div>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="m-0 text-[22px] font-semibold">{c.product} •••• {c.panLast4}</h1>
                <StatusChip tone={tone(c.status)}>{label(c.status)}</StatusChip>
              </div>
              <p className="m-0 mt-1 text-[13px] text-admin-muted">
                {c.kind === "CREDIT" ? "Credit" : "Debit"} card · {c.holderName} · expires {c.expiry} · issued {formatDateOnly(c.issuedAt)} ·{" "}
                {can("customers.view") ? <Link href={`/admin/customers/${c.customer.id}`} className={linkCls}>{c.customer.name}</Link> : c.customer.name}
              </p>
            </div>
          </Card>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <KpiTile label="Status" value={label(c.status)} sub={c.blockReason ? `Blocked: ${label(c.blockReason.replace(/_/g, " "))}` : undefined} />
            {c.kind === "CREDIT" ? <KpiTile label="Limit" value={formatMoney(c.creditLimitPaise)} /> : <KpiTile label="Linked account" value={c.accountNumber} />}
            {c.kind === "CREDIT" ? <KpiTile label="Outstanding" value={formatMoney(c.outstandingPaise)} /> : null}
          </div>
          <Card className="p-5">
            <h2 className="m-0 mb-3 text-[15px] font-semibold">Controls</h2>
            <Dl
              rows={[
                ["Online", onOff(c.controls.onlineEnabled)],
                ["International", onOff(c.controls.internationalEnabled)],
                ["Contactless", onOff(c.controls.contactlessEnabled)],
                ["ATM limit", formatMoney(c.controls.atmLimitPaise)],
                ["POS limit", formatMoney(c.controls.posLimitPaise)],
                ["Online limit", formatMoney(c.controls.onlineLimitPaise)],
                ["Contactless limit", formatMoney(c.controls.contactlessLimitPaise)],
                ["PIN", c.pinSet ? "Set" : "Not set"],
              ]}
            />
          </Card>
          <Card className="min-w-0">
            <h2 className="m-0 px-5 pb-2 pt-4 text-[15px] font-semibold">Recent card transactions</h2>
            <DataTable
              label="Recent card transactions"
              minWidth={760}
              rows={c.recentTransactions}
              rowKey={(r) => r.id}
              empty="No card transactions yet."
              columns={[
                { key: "t", header: "Time", render: (r) => formatIst(r.createdAt) },
                { key: "m", header: "Merchant", render: (r) => r.merchant },
                { key: "ch", header: "Channel", render: (r) => label(r.channel) + (r.international ? " · international" : "") },
                { key: "a", header: "Amount", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.amountPaise)}</b> },
                { key: "s", header: "Status", render: (r) => <StatusChip tone={r.status === "APPROVED" || r.status === "SUCCESS" ? "ok" : "fail"}>{label(r.status)}</StatusChip> },
                { key: "d", header: "Decline", render: (r) => r.declineText ?? "—" },
              ]}
            />
          </Card>
          {c.kind === "CREDIT" ? (
            <Card className="min-w-0">
              <h2 className="m-0 px-5 pb-2 pt-4 text-[15px] font-semibold">Statements</h2>
              <DataTable
                label="Statements"
                minWidth={640}
                rows={c.statements}
                rowKey={(r) => r.periodStart}
                empty="No statements yet."
                columns={[
                  { key: "p", header: "Period", render: (r) => `${formatDateOnly(r.periodStart)} to ${formatDateOnly(r.periodEnd)}` },
                  { key: "d", header: "Due date", render: (r) => formatDateOnly(r.dueDate) },
                  { key: "b", header: "Statement balance", align: "right", render: (r) => formatMoney(r.statementBalancePaise) },
                  { key: "m", header: "Minimum due", align: "right", render: (r) => formatMoney(r.minimumDuePaise) },
                ]}
              />
            </Card>
          ) : null}
        </>
      )}
    </Async>
  );
}
