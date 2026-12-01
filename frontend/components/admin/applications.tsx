"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import type { AdminApplication } from "@/lib/admin-types";
import { Card, DataTable, ErrorState, FilterBar, KpiTile, Pagination, SearchBox, Sel, StatusChip, linkCls, useAsync, useDebounced, type Tone } from "./ui";
import { formatIst, formatMoney } from "./format";

export const APP_STATUS: Record<string, { label: string; tone: Tone }> = {
  SUBMITTED: { label: "Submitted", tone: "info" },
  UNDER_REVIEW: { label: "Under review", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  DISBURSED: { label: "Disbursed", tone: "ok" },
  DECLINED: { label: "Declined", tone: "fail" },
};
export const REC: Record<string, { label: string; tone: Tone }> = {
  APPROVE: { label: "Approve", tone: "ok" },
  REFER: { label: "Refer", tone: "warn" },
  DECLINE: { label: "Decline", tone: "fail" },
};
export const AppStatusChip = ({ status, large }: { status: string; large?: boolean }) => {
  const s = APP_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <StatusChip tone={s.tone} large={large}>{s.label}</StatusChip>;
};
export const RecChip = ({ rec }: { rec: string }) => {
  const s = REC[rec] ?? { label: rec, tone: "neutral" as Tone };
  return <StatusChip tone={s.tone}>{s.label}</StatusChip>;
};

export const scoreColor = (n: number) => (n >= 750 ? "#0E6B4C" : n >= 680 ? "#8A4108" : "#A52422");
const OPEN = "SUBMITTED,UNDER_REVIEW";
const ALL = "SUBMITTED,UNDER_REVIEW,APPROVED,DECLINED,DISBURSED";

/** Application queue for one type (loans or cards), shared by both screens. */
export function ApplicationsPanel({ type }: { type: "LOAN" | "CREDIT_CARD" }) {
  const [scope, setScope] = useState<"open" | "all">("open");
  const [q, setQ] = useState("");
  const [rec, setRec] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(
    () => adminApi.applications({ type, status: scope === "open" ? OPEN : ALL, recommendation: rec, q: dq.trim(), page, pageSize }),
    [type, scope, rec, dq, page, pageSize],
  );
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const chip = (key: "open" | "all", label: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={scope === key}
      onClick={() => reset(() => setScope(key))}
      className={`h-9 rounded-lg border px-3.5 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue ${scope === key ? "border-admin-blue bg-admin-selected text-admin-blue-ink" : "border-admin-input-border bg-white text-admin-ink"}`}
    >
      {label}
    </button>
  );
  return (
    <>
      {d ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
          <KpiTile label="Submitted" value={d.counts.submitted} />
          <KpiTile label="Under review" value={d.counts.underReview} />
          <KpiTile label="Approved today" value={d.counts.approvedToday} />
          <KpiTile label="Declined today" value={d.counts.declinedToday} />
        </div>
      ) : null}
      <Card className="min-w-0">
        <FilterBar tight>
          {chip("open", "Open")}
          {chip("all", "All")}
          <SearchBox label="Search applications" placeholder="Reference or customer" value={q} onChange={(v) => reset(() => setQ(v))} />
          <Sel label="Recommendation" value={rec} onChange={(v) => reset(() => setRec(v))} options={[["", "Recommendation: any"], ["APPROVE", "Approve"], ["REFER", "Refer"], ["DECLINE", "Decline"]]} />
        </FilterBar>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <>
            <DataTable<AdminApplication>
              label="Applications"
              minWidth={980}
              rows={d ? d.items : null}
              loading={state.loading}
              rowKey={(r) => r.id}
              empty="No applications match these filters."
              columns={[
                { key: "ref", header: "Application", render: (r) => (<><Link href={`/admin/applications/${r.id}`} className={linkCls}>{r.reference}</Link><div className="text-[11px] text-admin-muted">{formatIst(r.submittedAt)}</div></>) },
                { key: "app", header: "Applicant", render: (r) => (<><div className="font-medium">{r.customer.name}</div><div className="text-[11px] text-admin-muted">{r.customer.customerNumber ?? "—"}</div></>) },
                { key: "prod", header: "Product", render: (r) => r.productName },
                { key: "amt", header: "Amount", align: "right", render: (r) => <b className="font-semibold">{r.type === "LOAN" ? formatMoney(r.amountPaise) : r.recommendedLimitPaise ? `Limit ${formatMoney(r.recommendedLimitPaise)}` : "—"}</b> },
                { key: "score", header: "Sandbox score", render: (r) => <b className="font-semibold" style={{ color: scoreColor(r.sandboxScore) }}>{r.sandboxScore}</b> },
                { key: "foir", header: "FOIR", render: (r) => (r.foirBps === null ? "—" : `${Math.round(r.foirBps / 100)}%`) },
                { key: "rec", header: "Recommendation", render: (r) => <RecChip rec={r.recommendation} /> },
                { key: "st", header: "Status", render: (r) => <AppStatusChip status={r.status} /> },
              ]}
            />
            {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
          </>
        )}
      </Card>
    </>
  );
}
