"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminDepositRow } from "@/lib/admin-types";
import { Card, CustomerCell, DataTable, ErrorState, FilterBar, PageHeader, Pagination, RequirePerms, SearchBox, Sel, StatusChip, linkCls, useAsync, useDebounced, type Tone } from "@/components/admin/ui";
import { DEPOSIT_LABEL, formatDateOnly, formatMoney, formatRate } from "@/components/admin/format";

export default function DepositsPage() {
  return (
    <RequirePerms any={["deposits.view"]}>
      <DepositList />
    </RequirePerms>
  );
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "ok" },
  MATURED: { label: "Matured", tone: "neutral" },
  CLOSED_PREMATURE: { label: "Closed early", tone: "warn" },
};

function DepositList() {
  const [q, setQ] = useState("");
  const [product, setProduct] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.deposits({ q: dq.trim(), product, status, page, pageSize }), [dq, product, status, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <>
      <PageHeader title="Deposits" subtitle={d ? `${d.counts.total} deposits · ${d.counts.active} active · ${formatMoney(d.counts.activePrincipalPaise)} active principal` : "Loading deposits"} />
      <Card className="min-w-0">
        <FilterBar>
          <SearchBox label="Search deposits" placeholder="Deposit number, customer name or number" value={q} onChange={(v) => reset(() => setQ(v))} />
          <Sel label="Type" value={product} onChange={(v) => reset(() => setProduct(v))} options={[["", "Type: any"], ["REGULAR_FD", "Fixed deposit"], ["TAX_SAVER_FD", "Tax-saver FD"], ["RECURRING", "Recurring"]]} />
          <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["MATURED", "Matured"], ["CLOSED_PREMATURE", "Closed early"]]} />
        </FilterBar>
        {state.error ? <ErrorState error={state.error} onRetry={state.reload} /> : (
          <>
            <DataTable<AdminDepositRow>
              label="Deposits"
              minWidth={980}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No deposits match these filters."
              columns={[
                { key: "n", header: "Deposit", render: (r) => <Link href={`/admin/deposits/${r.id}`} className={linkCls}>{r.depositNumber}</Link> },
                { key: "c", header: "Customer", render: (r) => <CustomerCell c={r.customer} /> },
                { key: "t", header: "Type", render: (r) => DEPOSIT_LABEL[r.product] },
                { key: "p", header: "Principal", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.principalPaise)}</b> },
                { key: "r", header: "Rate", render: (r) => formatRate(r.rateBps) },
                { key: "o", header: "Opened", render: (r) => formatDateOnly(r.openedOn) },
                { key: "m", header: "Matures", render: (r) => formatDateOnly(r.maturityDate) },
                { key: "s", header: "Status", render: (r) => <StatusChip tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusChip> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </Card>
    </>
  );
}
