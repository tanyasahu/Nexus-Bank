"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { adminApi, type Params } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import type { AdminAuditEntry } from "@/lib/admin-types";
import { Btn, Card, DateInput, EmptyState, ErrorState, FilterBar, KeyValueList, PageHeader, Pagination, RequirePerms, SearchBox, Sel, Skeleton, cx, errorMessage, linkCls, useAsync, useDebounced } from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { formatAuditTime } from "@/components/admin/format";

export default function AuditLogPage() {
  return (
    <RequirePerms any={["audit.view"]}>
      <Audit />
    </RequirePerms>
  );
}

function CustomerPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const res = useAsync(() => (dq.trim().length >= 2 ? adminApi.customers({ q: dq.trim(), pageSize: 5 }) : Promise.resolve(null)), [dq]);
  if (value) {
    return (
      <span className="inline-flex h-9 items-center gap-2 rounded-lg border border-admin-input-border bg-admin-blue-soft px-3 text-[13px] text-admin-blue-ink">
        {value.name}
        <button type="button" aria-label="Clear customer filter" className="font-bold" onClick={() => onChange(null)}>✕</button>
      </span>
    );
  }
  return (
    <div className="relative">
      <SearchBox label="Customer" placeholder="Customer name or number" value={q} onChange={setQ} className="w-[240px] max-w-[240px]" />
      {res.data && res.data.items.length > 0 ? (
        <ul role="listbox" aria-label="Matching customers" className="absolute left-0 top-10 z-20 m-0 w-[280px] list-none rounded-lg border border-admin-border bg-white p-1 shadow-lg">
          {res.data.items.map((c) => (
            <li key={c.id} role="option" aria-selected="false">
              <button type="button" className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-admin-canvas" onClick={() => { onChange({ id: c.id, name: c.name }); setQ(""); }}>
                <span className="font-medium">{c.name}</span>
                <span className="text-[11px] text-admin-muted">{c.customerNumber ?? "—"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Audit() {
  const { can } = useAdmin();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [actorType, setActorType] = useState("");
  const [actorId, setActorId] = useState("");
  const [action, setAction] = useState("");
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const pageSize = 25;
  const dq = useDebounced(q);

  const filters: Params = { from, to, actorType, actorId, action, customerId: customer?.id, q: dq.trim() };
  const state = useAsync(() => adminApi.audit({ ...filters, page, pageSize }), [from, to, actorType, actorId, action, customer?.id, dq, page]);
  const actions = useAsync(() => adminApi.auditActions(), []);
  const admins = useAsync(() => (can("users.manage") ? adminApi.users({ pageSize: 100 }) : Promise.resolve(null)), []);
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const d = state.data;

  async function exportCsv() {
    setExporting(true);
    setExportNote(null);
    setExportError(null);
    try {
      const { blob, filename, truncated } = await adminApi.auditExport(filters);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportNote(truncated ? "Showing the first 10,000 rows. Narrow the filters to export the rest." : "Export downloaded.");
    } catch (e) {
      setExportError(e instanceof ApiError && e.status === 403 ? "Your role can't export the audit log." : errorMessage(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Append-only record of customer, admin and system actions"
        actions={can("audit.export") ? <Btn onClick={exportCsv} disabled={exporting}>{exporting ? "Exporting…" : "Export CSV"}</Btn> : undefined}
      />
      {exportNote ? <div role="status" className="rounded-lg bg-admin-blue-soft px-3 py-2 text-[13px] text-admin-info-fg">{exportNote}</div> : null}
      {exportError ? <div role="alert" className="rounded-lg bg-admin-fail-bg px-3 py-2 text-[13px] text-admin-fail-fg">{exportError}</div> : null}
      <Card className="min-w-0">
        <FilterBar>
          <DateInput label="From date" value={from} onChange={(v) => reset(() => setFrom(v))} />
          <DateInput label="To date" value={to} onChange={(v) => reset(() => setTo(v))} />
          <Sel label="Actor type" value={actorType} onChange={(v) => reset(() => setActorType(v))} options={[["", "Actor type: any"], ["CUSTOMER", "Customer"], ["ADMIN", "Admin"], ["SYSTEM", "System"]]} />
          {admins.data ? <Sel label="Actor" value={actorId} onChange={(v) => reset(() => setActorId(v))} options={[["", "Actor: any"], ...admins.data.items.map((u) => [u.id, u.name] as [string, string])]} /> : null}
          <Sel label="Action" value={action} onChange={(v) => reset(() => setAction(v))} options={[["", "Action: any"], ...(actions.data?.actions ?? []).map((a) => [a.code, a.label] as [string, string])]} />
          {can("customers.view") ? <CustomerPicker value={customer} onChange={(v) => reset(() => setCustomer(v))} /> : null}
          <SearchBox label="Search action or reason" placeholder="Search action or reason" value={q} onChange={(v) => reset(() => setQ(v))} />
        </FilterBar>
        {state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : !d ? (
          <Skeleton />
        ) : (
          <>
            <div className="overflow-x-auto" role="region" aria-label="Audit log entries" tabIndex={0}>
              <table className={cx("w-full border-collapse text-[13px]", state.loading && "opacity-60")} style={{ minWidth: 980 }}>
                <caption className="sr-only">Audit log entries</caption>
                <thead>
                  <tr className="bg-admin-canvas text-left">
                    {["Time", "Actor", "Action", "Target", "Reason"].map((h, i) => (
                      <th key={h} scope="col" className={cx("py-2.5 pr-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-muted", i === 0 ? "pl-4" : "pl-2")}>{h}</th>
                    ))}
                    <th scope="col" className="w-10 py-2.5 pr-4"><span className="sr-only">Details</span></th>
                  </tr>
                </thead>
                <tbody>
                  {d.items.length === 0 ? (
                    <tr><td colSpan={6}><EmptyState>No audit entries match these filters.</EmptyState></td></tr>
                  ) : d.items.map((e: AdminAuditEntry) => (
                    <Fragment key={e.id}>
                      <tr className="border-t border-admin-divider align-top">
                        <td className="whitespace-nowrap py-2.5 pl-4 pr-2 text-admin-ink-2">{formatAuditTime(e.createdAt)}</td>
                        <td className="px-2 py-2.5"><div className="font-medium">{e.actorName}</div><div className="text-[11px] text-admin-muted">{e.actorRole ?? (e.actorType === "ADMIN" ? "Admin" : e.actorType === "SYSTEM" ? "System" : "Customer")}</div></td>
                        <td className="px-2 py-2.5"><span title={e.action} className="font-medium">{e.actionLabel}</span></td>
                        <td className="px-2 py-2.5">{e.customer ? (<><div className="font-medium">{can("customers.view") ? <Link href={`/admin/customers/${e.customer.id}`} className={linkCls}>{e.customer.name}</Link> : e.customer.name}</div><div className="text-[11px] text-admin-muted">{e.customer.customerNumber ?? "—"}</div></>) : "—"}</td>
                        <td className="px-2 py-2.5 text-admin-ink-2">{e.reason ?? "—"}</td>
                        <td className="py-2.5 pr-4">
                          <button type="button" aria-expanded={open === e.id} aria-label={`${open === e.id ? "Hide" : "Show"} details for ${e.actionLabel}`} onClick={() => setOpen(open === e.id ? null : e.id)} className="h-7 w-7 rounded-md border border-admin-border text-admin-ink hover:bg-admin-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue">{open === e.id ? "⌃" : "⌄"}</button>
                        </td>
                      </tr>
                      {open === e.id ? (
                        <tr className="bg-admin-canvas"><td colSpan={6} className="px-4 py-3">{e.metadata ? <KeyValueList data={e.metadata} /> : <span className="text-admin-muted">No further details.</span>}</td></tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
