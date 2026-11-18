"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminPosting } from "@/lib/admin-types";
import { Async, Card, CustomerStatusChip, DataTable, DateInput, ErrorState, FilterBar, KpiTile, Pagination, RequirePerms, Sel, StatusChip, cx, linkCls, useAsync } from "@/components/admin/ui";
import { LedgerDrawer } from "@/components/admin/transaction-drawers";
import { useAdmin } from "@/components/admin/provider";
import { ACCOUNT_TYPE_LABEL, formatDateOnly, formatMoney, formatRate } from "@/components/admin/format";

export default function AccountDetailPage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["accounts.view"]}>
      <Detail id={params.id} />
    </RequirePerms>
  );
}

function Detail({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.account(id), [id]);
  return (
    <Async state={state}>
      {(a) => (
        <>
          <div className="text-[13px]"><Link href="/admin/accounts" className={linkCls}>← Accounts</Link></div>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="m-0 text-[22px] font-semibold">{a.accountNumber}</h1>
                <StatusChip tone={a.status === "ACTIVE" ? "ok" : "neutral"}>{a.status === "ACTIVE" ? "Active" : "Closed"}</StatusChip>
                <CustomerStatusChip status={a.customerStatus} />
              </div>
              <p className="m-0 mt-1 text-[13px] text-admin-muted">
                {ACCOUNT_TYPE_LABEL[a.type]} · {a.branch} · IFSC {a.ifsc} · opened {formatDateOnly(a.openedAt)} ·{" "}
                {can("customers.view") ? <Link href={`/admin/customers/${a.customer.id}`} className={linkCls}>{a.customer.name}</Link> : a.customer.name}
                {a.customer.customerNumber ? ` (${a.customer.customerNumber})` : ""}
              </p>
            </div>
          </Card>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <KpiTile label="Balance" value={formatMoney(a.balancePaise)} />
            <KpiTile label="Available" value={formatMoney(a.availablePaise)} />
            <KpiTile label="On hold" value={formatMoney(a.holdPaise)} />
            <KpiTile label="Interest rate" value={formatRate(a.interestRateBps)} />
          </div>
          <Postings id={id} />
        </>
      )}
    </Async>
  );
}

function Postings({ id }: { id: string }) {
  const { can } = useAdmin();
  const [type, setType] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const pageSize = 25;
  const state = useAsync(() => adminApi.accountPostings(id, { type, from, to, page, pageSize }), [id, type, from, to, page]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <Card className="min-w-0">
      <div className="px-5 pb-1 pt-4"><h2 className="m-0 text-[15px] font-semibold">Postings</h2></div>
      <FilterBar>
        <Sel label="Posting type" value={type} onChange={(v) => reset(() => setType(v))} options={[["all", "All"], ["credit", "Credit"], ["debit", "Debit"]]} />
        <DateInput label="From date" value={from} onChange={(v) => reset(() => setFrom(v))} />
        <DateInput label="To date" value={to} onChange={(v) => reset(() => setTo(v))} />
      </FilterBar>
      {state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : (
        <>
          <DataTable<AdminPosting>
            label="Postings"
            minWidth={900}
            rows={d ? d.items : null}
            loading={state.loading}
            rowKey={(r) => r.id}
            empty="No postings match these filters."
            columns={[
              { key: "d", header: "Date", render: (r) => formatDateOnly(r.valueDate) },
              { key: "r", header: "Reference", render: (r) => (can("transactions.view") ? <button type="button" className={cx(linkCls, "bg-transparent p-0")} onClick={() => setOpen(r.journalEntryId)}>{r.reference}</button> : r.reference) },
              { key: "n", header: "Description", render: (r) => r.description },
              { key: "db", header: "Debit", align: "right", render: (r) => (r.amountPaise < 0 ? formatMoney(-r.amountPaise) : "") },
              { key: "cr", header: "Credit", align: "right", render: (r) => (r.amountPaise > 0 ? formatMoney(r.amountPaise) : "") },
              { key: "b", header: "Balance after", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.balanceAfterPaise)}</b> },
            ]}
          />
          {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} /> : null}
        </>
      )}
      {open ? <LedgerDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </Card>
  );
}
