"use client";

import { useState } from "react";
import { adminApi } from "@/lib/admin-api";
import type { KycQueueItem } from "@/lib/admin-types";
import { Card, DataTable, ErrorState, FilterBar, KpiTile, LinkBtn, PageHeader, Pagination, RequirePerms, useAsync } from "@/components/admin/ui";
import { formatAge } from "@/components/admin/format";

export default function KycQueuePage() {
  return (
    <RequirePerms any={["kyc.review"]}>
      <Queue />
    </RequirePerms>
  );
}

const SCOPES = [
  { key: "open", label: "Open", status: undefined },
  { key: "approved", label: "Approved", status: "APPROVED" },
  { key: "rejected", label: "Rejected", status: "REJECTED" },
] as const;

function checksColor(a: { passed: number; total: number }) {
  return a.passed >= a.total ? "#0E6B4C" : a.total - a.passed === 1 ? "#8A4108" : "#A52422";
}

function Queue() {
  const [scope, setScope] = useState<(typeof SCOPES)[number]["key"]>("open");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const status = SCOPES.find((s) => s.key === scope)?.status;
  const state = useAsync(() => adminApi.kycQueue({ status, page, pageSize }), [scope, page, pageSize]);
  const d = state.data;
  return (
    <>
      <PageHeader title="KYC & Compliance" />
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        <KpiTile label="Pending review" value={d ? d.counts.pendingReview : "—"} />
        <KpiTile label="Awaiting customer info" value={d ? d.counts.additionalInfo : "—"} />
        <KpiTile label="Approved today" value={d ? d.counts.approvedToday : "—"} />
        <KpiTile label="Rejected today" value={d ? d.counts.rejectedToday : "—"} />
      </div>
      <Card className="min-w-0">
        <FilterBar>
          {SCOPES.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={scope === s.key}
              onClick={() => { setScope(s.key); setPage(1); }}
              className={`h-9 rounded-lg border px-3.5 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue ${scope === s.key ? "border-admin-blue bg-admin-selected text-admin-blue-ink" : "border-admin-input-border bg-white text-admin-ink"}`}
            >
              {s.label}
            </button>
          ))}
        </FilterBar>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <>
            <DataTable<KycQueueItem>
              label="KYC queue"
              minWidth={960}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.submissionId}
              empty={scope === "open" ? "Nothing is waiting for review." : "No submissions match these filters."}
              columns={[
                { key: "id", header: "Application", render: (r) => <span className="font-semibold">KYC-{r.submissionId.slice(0, 8).toUpperCase()}</span> },
                { key: "a", header: "Applicant", render: (r) => (<><div className="font-medium">{r.customer.name}</div><div className="text-[11px] text-admin-muted">{r.customer.email}</div></>) },
                { key: "c", header: "Auto-checks", render: (r) => (r.autoChecks ? <b className="font-semibold" style={{ color: checksColor(r.autoChecks) }}>{r.autoChecks.passed} of {r.autoChecks.total} passed</b> : "—") },
                { key: "r", header: "Reason in queue", render: (r) => r.reasonInQueue },
                { key: "age", header: "Age", render: (r) => <b className="font-semibold" style={{ color: r.ageHours > 48 ? "#A52422" : r.ageHours > 24 ? "#8A4108" : undefined }}>{formatAge(r.ageHours)}</b> },
                { key: "go", header: <span className="sr-only">Review</span>, align: "right", render: (r) => <LinkBtn href={`/admin/kyc/${r.submissionId}`} variant="soft" size="sm" aria-label={`Review ${r.customer.name}`}>Review</LinkBtn> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </Card>
    </>
  );
}
