"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminLoanRow } from "@/lib/admin-types";
import {
  AdminTabs, Async, Card, CustomerCell, CustomerStatusChip, DataTable, ErrorState, FilterBar, KpiTile, NoAccess, PageHeader, Pagination, SearchBox, Sel, StatusChip,
  linkCls, useAsync, useDebounced, useUrlParam, type TabDef,
} from "@/components/admin/ui";
import { ApplicationsPanel } from "@/components/admin/applications";
import { useAdmin } from "@/components/admin/provider";
import { formatDateOnly, formatMoney } from "@/components/admin/format";

export default function LoansPage() {
  const { can } = useAdmin();
  const [tab, setTab] = useUrlParam("tab");
  const tabs: TabDef[] = [
    ...(can("loans.approve") ? [{ key: "applications", label: "Applications" }] : []),
    ...(can("loans.view") ? [{ key: "loans", label: "Loans" }, { key: "overdue", label: "Overdue EMIs" }] : []),
  ];
  if (tabs.length === 0) return <NoAccess />;
  const active = tabs.some((t) => t.key === tab) ? tab : tabs[0].key;
  return (
    <>
      <PageHeader title="Loan operations" />
      <Card className="min-w-0">
        <AdminTabs label="Loan sections" tabs={tabs} value={active} onChange={setTab} />
        <div role="tabpanel" aria-labelledby={`tab-${active}`}>
          {active === "applications" && <ApplicationsPanel type="LOAN" />}
          {active === "loans" && <LoanBook />}
          {active === "overdue" && <Overdue />}
        </div>
      </Card>
    </>
  );
}

const LoanStatusChip = ({ l }: { l: AdminLoanRow }) =>
  l.overdue ? <StatusChip tone="fail">Overdue · {l.daysPastDue} days</StatusChip> : <StatusChip tone={l.status === "ACTIVE" ? "ok" : "neutral"}>{l.status === "ACTIVE" ? "Active" : "Closed"}</StatusChip>;

function LoanBook() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [product, setProduct] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.loans({ q: dq.trim(), status, productCode: product, page, pageSize }), [dq, status, product, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <div className="flex flex-col gap-4">
      {d ? (
        <div className="grid gap-3 px-5 pt-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          <KpiTile label="Active loans" value={d.counts.active} />
          <KpiTile label="Outstanding" value={formatMoney(d.outstandingPrincipalPaise)} />
          <KpiTile label="Overdue" value={d.counts.overdue} sub={d.counts.overdue > 0 ? "Needs follow-up" : undefined} subTone="danger" />
          <KpiTile label="Closed" value={d.counts.closed} />
        </div>
      ) : null}
      <div>
        <FilterBar>
          <SearchBox label="Search loans" placeholder="Loan number, customer name or number" value={q} onChange={(v) => reset(() => setQ(v))} />
          <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["CLOSED", "Closed"]]} />
          <Sel label="Product" value={product} onChange={(v) => reset(() => setProduct(v))} options={[["", "Product: any"], ["PL", "Personal loan"], ["HL", "Home loan"], ["VL", "Vehicle loan"], ["ED", "Education loan"]]} />
        </FilterBar>
        {state.error ? <ErrorState error={state.error} onRetry={state.reload} /> : (
          <>
            <DataTable<AdminLoanRow>
              label="Loans"
              minWidth={980}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No loans match these filters."
              columns={[
                { key: "n", header: "Loan", render: (r) => <Link href={`/admin/loans/${r.id}`} className={linkCls}>{r.loanNumber}</Link> },
                { key: "b", header: "Borrower", render: (r) => <CustomerCell c={r.customer} /> },
                { key: "p", header: "Product", render: (r) => r.productName },
                { key: "pr", header: "Principal", align: "right", render: (r) => formatMoney(r.principalPaise) },
                { key: "o", header: "Outstanding", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.outstandingPrincipalPaise)}</b> },
                { key: "e", header: "EMI", align: "right", render: (r) => formatMoney(r.emiPaise) },
                { key: "nd", header: "Next due", render: (r) => formatDateOnly(r.nextDueDate) },
                { key: "s", header: "Status", render: (r) => <LoanStatusChip l={r} /> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

const AGING_COLORS = ["#F2A33A", "#B45309", "#C8312F", "#101B35"];

/** Fetched per row: the overdue list rows don't carry the last failure text (TD gap, read from the loan detail). */
function LastFailure({ id }: { id: string }) {
  const s = useAsync(() => adminApi.loan(id), [id]);
  if (s.error) return <span className="text-admin-muted">—</span>;
  if (!s.data) return <span className="text-admin-muted">…</span>;
  const f = s.data.repayments.find((r) => r.status === "FAILED");
  return <>{f ? f.failureText ?? f.failureCode ?? "Failed" : "—"}</>;
}

function CustomerStatusCell({ id }: { id: string }) {
  const { can } = useAdmin();
  const s = useAsync(() => (can("customers.view") ? adminApi.customer(id) : Promise.resolve(null)), [id]);
  if (!s.data) return <span className="text-admin-muted">—</span>;
  return <CustomerStatusChip status={s.data.status} />;
}

function Overdue() {
  const aging = useAsync(() => adminApi.loanAging(), []);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const state = useAsync(() => adminApi.loans({ overdue: true, status: "ACTIVE", sort: "dpd_desc", page, pageSize }), [page]);
  const d = state.data;
  return (
    <div className="flex flex-col gap-4 p-5">
      <Async state={aging} inline>
        {(a) => (
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
            {a.buckets.map((b, i) => (
              <div key={b.key} className="flex flex-col gap-1 rounded-xl border border-admin-border bg-white px-4 py-3.5" style={{ borderTop: `4px solid ${AGING_COLORS[i]}` }}>
                <span className="text-[12px] text-admin-muted">{b.label}</span>
                <span className="text-[22px] font-semibold">{formatMoney(b.overduePaise)}</span>
                <span className="text-[12px] font-semibold text-admin-muted">{b.loans} loans</span>
              </div>
            ))}
          </div>
        )}
      </Async>
      <section aria-label="Overdue instalments" className="rounded-xl border border-admin-border">
        <h2 className="m-0 px-4 py-3.5 text-[15px] font-semibold">Overdue instalments</h2>
        {state.error ? <ErrorState error={state.error} onRetry={state.reload} /> : (
          <>
            <DataTable<AdminLoanRow>
              label="Overdue instalments"
              minWidth={900}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No overdue loans."
              columns={[
                { key: "l", header: "Loan", render: (r) => <Link href={`/admin/loans/${r.id}`} className={linkCls}>{r.loanNumber}</Link> },
                { key: "b", header: "Borrower", render: (r) => <CustomerCell c={r.customer} /> },
                { key: "d", header: "Days past due", render: (r) => <b className="font-semibold" style={{ color: r.daysPastDue >= 31 ? "#A52422" : undefined }}>{r.daysPastDue}</b> },
                { key: "f", header: "Last failure reason", render: (r) => <LastFailure id={r.id} /> },
                { key: "a", header: "Overdue amount", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.overdueAmountPaise)}</b> },
                { key: "cs", header: "Customer status", render: (r) => <CustomerStatusCell id={r.customer.id} /> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} /> : null}
          </>
        )}
      </section>
    </div>
  );
}
