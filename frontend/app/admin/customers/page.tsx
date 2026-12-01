"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { adminApi } from "@/lib/admin-api";
import { Card, CustomerStatusText, DataTable, ErrorState, FilterBar, KycChip, NoAccess, PageHeader, Pagination, RequirePerms, SearchBox, Sel, useAsync, useDebounced } from "@/components/admin/ui";
import { ApiError } from "@/lib/api";
import { TIER_LABEL, formatMoney, formatRelative } from "@/components/admin/format";
import type { AdminCustomerListItem } from "@/lib/admin-types";

export default function CustomersPage() {
  return (
    <RequirePerms any={["customers.view"]}>
      <CustomerList />
    </RequirePerms>
  );
}

function CustomerList() {
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [status, setStatus] = useState("");
  const [kyc, setKyc] = useState("");
  const [activated, setActivated] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(
    () => adminApi.customers({ q: dq.trim(), status, kycStatus: kyc, activated, page, pageSize }),
    [dq, status, kyc, activated, page, pageSize],
  );
  const d = state.data;
  const restricted = d ? d.counts.debitFrozen + d.counts.totalFrozen : 0;
  const reset = (fn: () => void) => { fn(); setPage(1); };

  if (state.error instanceof ApiError && state.error.status === 403) return <NoAccess />;
  return (
    <>
      <PageHeader title="Customers" subtitle={d ? `${d.counts.total} customers · ${restricted} restricted` : "Loading customers"} />
      <Card className="min-w-0">
        <FilterBar>
          <SearchBox label="Search customers" placeholder="Customer name, number, mobile, email" value={q} onChange={(v) => reset(() => setQ(v))} />
          <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["DEBIT_FROZEN", "Debit freeze"], ["TOTAL_FROZEN", "Total freeze"], ["CLOSED", "Closed"]]} />
          <Sel label="KYC" value={kyc} onChange={(v) => reset(() => setKyc(v))} options={[["", "KYC: any"], ["APPROVED", "Verified"], ["PENDING_REVIEW", "Pending"], ["ADDITIONAL_INFO_REQUESTED", "Info requested"], ["REJECTED", "Rejected"], ["IN_PROGRESS", "In progress"], ["NOT_STARTED", "Not started"]]} />
          <Sel label="Activated" value={activated} onChange={(v) => reset(() => setActivated(v))} options={[["", "Activated: any"], ["true", "Activated"], ["false", "Not activated"]]} />
        </FilterBar>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <>
            <DataTable<AdminCustomerListItem>
              label="Customers"
              minWidth={980}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No customers match these filters."
              columns={[
                { key: "name", header: "Customer", render: (r) => (<><Link href={`/admin/customers/${r.id}`} className="font-semibold text-admin-ink no-underline hover:text-admin-blue hover:underline">{r.name}</Link><div className="text-[11px] text-admin-muted">{r.mobileMasked}</div></>) },
                { key: "num", header: "Customer ID", render: (r) => <span className="text-admin-ink-2">{r.customerNumber ?? "—"}</span> },
                { key: "tier", header: "Segment", render: (r) => (r.tier ? TIER_LABEL[r.tier] : "—") },
                { key: "val", header: "Relationship value", align: "right", render: (r) => <span className="font-semibold">{formatMoney(r.relationshipValuePaise)}</span> },
                { key: "kyc", header: "KYC", render: (r) => <KycChip status={r.kycStatus} /> },
                { key: "status", header: "Status", render: (r) => <CustomerStatusText status={r.status} /> },
                { key: "last", header: "Last activity", render: (r) => <span className="text-admin-ink-2">{formatRelative(r.lastLoginAt)}</span> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </Card>
    </>
  );
}
