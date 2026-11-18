"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminCardRow } from "@/lib/admin-types";
import { AdminTabs, Card, CustomerCell, DataTable, ErrorState, FilterBar, NoAccess, PageHeader, Pagination, SearchBox, Sel, StatusChip, linkCls, useAsync, useDebounced, useUrlParam, type TabDef } from "@/components/admin/ui";
import { ApplicationsPanel } from "@/components/admin/applications";
import { useAdmin } from "@/components/admin/provider";
import { formatDateOnly, formatMoney } from "@/components/admin/format";

export default function CardsPage() {
  const { can } = useAdmin();
  const [tab, setTab] = useUrlParam("tab");
  const tabs: TabDef[] = [
    ...(can("cards.view") ? [{ key: "cards", label: "Cards" }] : []),
    ...(can("cards.approve") ? [{ key: "applications", label: "Applications" }] : []),
  ];
  if (tabs.length === 0) return <NoAccess />;
  const active = tabs.some((t) => t.key === tab) ? tab : tabs[0].key;
  return (
    <>
      <PageHeader title="Cards" />
      <AdminTabs label="Card sections" tabs={tabs} value={active} onChange={setTab} />
      <div role="tabpanel" aria-labelledby={`tab-${active}`} className="flex min-w-0 flex-col gap-4">
        {active === "cards" ? <CardList /> : <ApplicationsPanel type="CREDIT_CARD" />}
      </div>
    </>
  );
}


const tone = (s: string) => (s === "ACTIVE" ? "ok" : s === "LOCKED" ? "warn" : "fail");
const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

function CardList() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.cards({ q: dq.trim(), kind, status, page, pageSize }), [dq, kind, status, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <Card className="min-w-0">
      <FilterBar tight>
        <SearchBox label="Search cards" placeholder="Last four digits, customer name or number" value={q} onChange={(v) => reset(() => setQ(v))} />
        <Sel label="Kind" value={kind} onChange={(v) => reset(() => setKind(v))} options={[["", "Kind: any"], ["DEBIT", "Debit"], ["CREDIT", "Credit"]]} />
        <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["LOCKED", "Locked"], ["BLOCKED", "Blocked"]]} />
        {d ? <span className="text-[13px] text-admin-muted">{d.counts.total} cards · {d.counts.active} active · {d.counts.locked} locked · {d.counts.blocked} blocked</span> : null}
      </FilterBar>
      {state.error ? <ErrorState error={state.error} onRetry={state.reload} /> : (
        <>
          <DataTable<AdminCardRow>
            label="Cards"
            minWidth={980}
            rows={d ? d.items : null}
            loading={state.loading}
            rowKey={(r) => r.id}
            empty="No cards match these filters."
            columns={[
              { key: "c", header: "Card", render: (r) => (<><Link href={`/admin/cards/${r.id}`} className={linkCls}>{r.product}</Link><div className="text-[11px] text-admin-muted">•••• {r.panLast4}</div></>) },
              { key: "cu", header: "Customer", render: (r) => <CustomerCell c={r.customer} /> },
              { key: "k", header: "Kind", render: (r) => (r.kind === "CREDIT" ? "Credit" : "Debit") },
              { key: "s", header: "Status", render: (r) => <StatusChip tone={tone(r.status)}>{label(r.status)}</StatusChip> },
              { key: "l", header: "Linked account / limit", render: (r) => (r.kind === "CREDIT" ? `Limit ${formatMoney(r.creditLimitPaise)}` : r.accountNumber) },
              { key: "i", header: "Issued", render: (r) => formatDateOnly(r.issuedAt) },
            ]}
          />
          {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
        </>
      )}
    </Card>
  );
}
