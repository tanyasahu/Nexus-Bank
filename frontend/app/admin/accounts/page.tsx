"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminAccountRow } from "@/lib/admin-types";
import { Card, CustomerCell, DataTable, ErrorState, FilterBar, PageHeader, Pagination, RequirePerms, SearchBox, Sel, StatusChip, linkCls, useAsync, useDebounced } from "@/components/admin/ui";
import { ACCOUNT_TYPE_LABEL, formatDateOnly, formatMoney } from "@/components/admin/format";

export default function AccountsPage() {
  return (
    <RequirePerms any={["accounts.view"]}>
      <AccountList />
    </RequirePerms>
  );
}

function AccountList() {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.accounts({ q: dq.trim(), type, status, page, pageSize }), [dq, type, status, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <>
      <PageHeader title="Accounts" subtitle={d ? `${d.counts.total} accounts · ${formatMoney(d.counts.totalBalancePaise)} total balance` : "Loading accounts"} />
      <Card className="min-w-0">
        <FilterBar>
          <SearchBox label="Search accounts" placeholder="Account number, customer name or number" value={q} onChange={(v) => reset(() => setQ(v))} />
          <Sel label="Type" value={type} onChange={(v) => reset(() => setType(v))} options={[["", "Type: any"], ["SAVINGS", "Savings"], ["CURRENT", "Current"], ["SALARY", "Salary"]]} />
          <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["CLOSED", "Closed"]]} />
        </FilterBar>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <>
            <DataTable<AdminAccountRow>
              label="Accounts"
              minWidth={980}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No accounts match these filters."
              columns={[
                { key: "n", header: "Account", render: (r) => <Link href={`/admin/accounts/${r.id}`} className={linkCls}>{r.accountNumber}</Link> },
                { key: "c", header: "Customer", render: (r) => <CustomerCell c={r.customer} /> },
                { key: "t", header: "Type", render: (r) => ACCOUNT_TYPE_LABEL[r.type] },
                { key: "s", header: "Status", render: (r) => <StatusChip tone={r.status === "ACTIVE" ? "ok" : "neutral"}>{r.status === "ACTIVE" ? "Active" : "Closed"}</StatusChip> },
                { key: "b", header: "Balance", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.balancePaise)}</b> },
                { key: "a", header: "Available", align: "right", render: (r) => formatMoney(r.availablePaise) },
                { key: "o", header: "Opened", render: (r) => formatDateOnly(r.openedAt) },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </Card>
    </>
  );
}
