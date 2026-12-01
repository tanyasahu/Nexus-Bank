"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ApiError, clearStoredAdminId } from "@/lib/api";
import { useAdmin } from "./provider";
import { KYC_LABEL, STATUS_LABEL, formatMoney } from "./format";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------------------------------------------------------------- data hooks */

export interface AsyncState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    fnRef
      .current()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Read and write one URL search param (used for ?tab=, ?view=, ?open=). */
export function useUrlParam(name: string, fallback = ""): [string, (v: string | null) => void] {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = sp.get(name) ?? fallback;
  const set = useCallback(
    (v: string | null) => {
      const next = new URLSearchParams(sp.toString());
      if (v === null || v === "") next.delete(name);
      else next.set(name, v);
      const s = next.toString();
      router.replace(`${pathname}${s ? `?${s}` : ""}`, { scroll: false });
    },
    [sp, router, pathname, name],
  );
  return [value, set];
}

export function errorMessage(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (e instanceof ApiError) return e.status === 0 ? e.message : e.message || fallback;
  return fallback;
}

/* ------------------------------------------------------------------ layout */

export function Card({ children, className, as: Tag = "section", ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "section" | "div" }) {
  return (
    <Tag className={cx("rounded-xl border border-admin-border bg-white", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="m-0 text-[22px] font-semibold text-admin-ink">{title}</h1>
        {subtitle ? <p className="m-0 mt-0.5 text-[13px] text-admin-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function KpiTile({ label, value, sub, subTone = "muted" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; subTone?: "muted" | "danger" | "up" }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-admin-border bg-white px-4 py-3.5">
      <span className="text-[12px] text-admin-muted">{label}</span>
      <span className="text-[22px] font-semibold tracking-[-0.01em] text-admin-ink">{value}</span>
      {sub ? (
        <span className={cx("text-[12px] font-semibold", subTone === "danger" ? "text-admin-danger" : subTone === "up" ? "text-admin-success" : "text-admin-muted")}>{sub}</span>
      ) : null}
    </div>
  );
}

export function KeyValueList({ data }: { data: Record<string, unknown> }) {
  const entries = Object.entries(data);
  if (entries.length === 0) return <p className="m-0 text-[13px] text-admin-muted">No details recorded.</p>;
  return (
    <dl className="m-0 grid grid-cols-[minmax(120px,200px)_1fr] gap-x-4 gap-y-1.5 text-[13px]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-admin-muted">{k}</dt>
          <dd className="m-0 break-words text-admin-ink">{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The drawer facts: two columns, label above value (AdminTransactions drawer `dl`). */
export function DlGrid({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-2 gap-3 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[12px] text-admin-muted">{k}</dt>
          <dd className="m-0 mt-0.5 break-words font-medium text-admin-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Dl({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-[130px_1fr] gap-x-4 gap-y-2 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-admin-muted">{k}</dt>
          <dd className="m-0 break-words font-medium text-admin-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ states */

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-5 animate-pulse rounded bg-admin-divider" />
      ))}
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="p-10 text-center text-[14px] text-admin-muted">{children}</div>;
}

export function ErrorState({ onRetry, message = "We couldn't load this. Try again.", error }: { onRetry?: () => void; message?: string; error?: unknown }) {
  const forbidden = error instanceof ApiError && error.status === 403;
  const unknown = forbidden && (error.code === "ADMIN_UNKNOWN" || error.message === "ADMIN_UNKNOWN");
  useEffect(() => {
    if (unknown) {
      clearStoredAdminId();
      window.location.href = "/admin/login";
    }
  }, [unknown]);
  if (forbidden) return <NoAccess />;
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center text-[13px] text-admin-ink">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry} className={btn("secondary", "md")}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function NoAccess() {
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-xl border border-admin-border bg-white p-8 text-center">
      <h1 className="m-0 text-[18px] font-semibold text-admin-ink">You don&apos;t have access to this screen.</h1>
      <p className="m-0 mt-2 text-[13px] text-admin-muted">Ask an IAM Administrator if you think you should.</p>
    </div>
  );
}

/** Renders loading, error, 403 no-access, or the loaded children. ADMIN_UNKNOWN signs the admin out. */
export function Async<T>({ state, children, skeletonRows, inline }: { state: AsyncState<T>; children: (d: T) => React.ReactNode; skeletonRows?: number; inline?: boolean }) {
  const { data, error, loading, reload } = state;
  const unknown = error instanceof ApiError && error.status === 403 && (error.code === "ADMIN_UNKNOWN" || error.message === "ADMIN_UNKNOWN");
  useEffect(() => {
    if (unknown) {
      clearStoredAdminId();
      window.location.href = "/admin/login";
    }
  }, [unknown]);
  if (error) {
    if (error instanceof ApiError && error.status === 403) return inline ? <ErrorState message="You don't have access to this." /> : <NoAccess />;
    if (error instanceof ApiError && error.status === 404) return <ErrorState message="We couldn't find that." />;
    return <ErrorState onRetry={reload} />;
  }
  if (data === null) return <Skeleton rows={skeletonRows} />;
  return <div className={loading ? "opacity-60 transition-opacity" : undefined}>{children(data)}</div>;
}

/** Page-level guard: the API stays the real gate, this only avoids rendering a screen the admin can't use. */
export function RequirePerms({ any, children }: { any: string[]; children: React.ReactNode }) {
  const { can } = useAdmin();
  if (!can(...any)) return <NoAccess />;
  return <>{children}</>;
}

/* ----------------------------------------------------------------- buttons */

type BtnVariant = "secondary" | "primary" | "danger" | "dangerTint" | "dangerOutline" | "success" | "soft";
type BtnSize = "sm" | "md" | "lg" | "xl";
const VARIANT: Record<BtnVariant, string> = {
  secondary: "border border-admin-input-border bg-white text-admin-ink hover:bg-admin-canvas",
  primary: "bg-admin-blue text-white hover:bg-admin-blue-hover",
  danger: "bg-admin-danger text-white hover:bg-[#A52422]",
  dangerTint: "bg-admin-fail-bg text-admin-fail-fg hover:bg-[#FADADA]",
  dangerOutline: "border border-[#F5C2C1] bg-white text-admin-fail-fg hover:bg-admin-fail-bg",
  success: "bg-admin-success text-white hover:bg-admin-ok-fg",
  soft: "bg-admin-blue-soft text-admin-blue-ink hover:bg-[#E0E7FF]",
};
// sm is the design's 30px table-row button (12px type, 6px radius); the rest are 8px radius, 13px type.
const SIZE: Record<BtnSize, string> = { sm: "h-[30px] rounded-md px-3 text-[12px]", md: "h-9 rounded-lg px-3.5 text-[13px]", lg: "h-10 rounded-lg px-4 text-[13px]", xl: "h-[42px] rounded-lg px-4 text-[13px]" };

export function btn(variant: BtnVariant = "secondary", size: BtnSize = "md") {
  return cx(
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-blue disabled:cursor-not-allowed disabled:opacity-50",
    VARIANT[variant],
    SIZE[size],
  );
}

export function Btn({ variant, size, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize }) {
  return <button type="button" className={cx(btn(variant, size), className)} {...rest} />;
}

export function LinkBtn({ variant, size, className, ...rest }: React.ComponentProps<typeof Link> & { variant?: BtnVariant; size?: BtnSize }) {
  return <Link className={cx(btn(variant, size), className)} {...rest} />;
}

export const linkCls = "font-semibold text-admin-blue no-underline hover:text-admin-blue-hover hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue";

/* ------------------------------------------------------------------- chips */

export type Tone = "ok" | "warn" | "fail" | "neutral" | "info" | "dark";
const TONE: Record<Tone, string> = {
  ok: "bg-admin-ok-bg text-admin-ok-fg",
  warn: "bg-admin-warn-bg text-admin-warn-fg",
  fail: "bg-admin-fail-bg text-admin-fail-fg",
  neutral: "bg-admin-divider text-admin-ink-2",
  info: "bg-admin-blue-soft text-admin-blue-ink",
  dark: "bg-admin-ink text-white",
};
export function StatusChip({ tone, children, square, large }: { tone: Tone; children: React.ReactNode; square?: boolean; large?: boolean }) {
  return (
    <span className={cx("inline-flex items-center whitespace-nowrap font-semibold", large ? "px-2.5 py-1 text-[12px]" : "px-2 py-0.5 text-[11px]", square ? "rounded" : "rounded-full", TONE[tone])}>
      {children}
    </span>
  );
}

export const customerStatusTone = (s: string): Tone => (s === "ACTIVE" ? "ok" : s === "DEBIT_FROZEN" ? "fail" : s === "TOTAL_FROZEN" ? "dark" : "neutral");
export const kycTone = (s: string): Tone =>
  s === "APPROVED" ? "ok" : s === "PENDING_REVIEW" ? "info" : s === "ADDITIONAL_INFO_REQUESTED" ? "warn" : s === "REJECTED" ? "fail" : "neutral";
/** The list's Status column is coloured text, not a chip (AdminCustomers `stColor`, weight 500). */
export const CustomerStatusText = ({ status }: { status: string }) => (
  <span className={cx("font-medium", status === "ACTIVE" ? "text-admin-ok-fg" : status === "CLOSED" ? "text-admin-muted" : "text-admin-fail-fg")}>{STATUS_LABEL[status] ?? status}</span>
);
export const CustomerStatusChip = ({ status }: { status: string }) => <StatusChip tone={customerStatusTone(status)}>{STATUS_LABEL[status] ?? status}</StatusChip>;
export const KycChip = ({ status }: { status: string }) => <StatusChip tone={kycTone(status)}>{KYC_LABEL[status] ?? status}</StatusChip>;

export const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  SUCCESS: { label: "Success", tone: "ok" },
  PROCESSING: { label: "Processing", tone: "warn" },
  FAILED: { label: "Failed", tone: "fail" },
  AWAITING_OTP: { label: "Awaiting OTP", tone: "neutral" },
};
export const PaymentChip = ({ status, large }: { status: string; large?: boolean }) => {
  const s = PAYMENT_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <StatusChip tone={s.tone} large={large}>{s.label}</StatusChip>;
};

/* ------------------------------------------------------------------- forms */

const fieldCls =
  "h-9 rounded-lg border border-admin-input-border bg-white px-2.5 text-[13px] text-admin-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue";

export function SearchBox({ label, placeholder, value, onChange, className }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <div className={cx("flex h-9 min-w-[200px] flex-1 basis-[260px] items-center gap-2 rounded-lg border border-admin-input-border bg-white px-2.5 focus-within:outline focus-within:outline-2 focus-within:outline-admin-blue", className ?? "max-w-[360px]")}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-4-4" />
      </svg>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-admin-ink outline-none placeholder:text-admin-muted"
      />
    </div>
  );
}

export function Sel({ label, value, onChange, options, className }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; className?: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cx(fieldCls, className)}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <input type="date" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls} />;
}

export function FilterBar({ children, tight }: { children: React.ReactNode; tight?: boolean }) {
  return <div className={cx("flex flex-wrap items-center gap-2 border-b border-admin-divider px-4", tight ? "py-3" : "py-3.5")}>{children}</div>;
}

export function TextInput({ label, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-admin-ink">{label}</label>
      <input id={id} {...rest} className={cx(fieldCls, "h-10 w-full", rest.className)} />
    </div>
  );
}

export function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-admin-ink">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cx(fieldCls, "h-10 w-full")}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </div>
  );
}

export function ReasonField({ label, value, onChange, min = 3, max = 500, rows = 3, error, hint, id: idProp }: { label: string; value: string; onChange: (v: string) => void; min?: number; max?: number; rows?: number; error?: string | null; hint?: string; id?: string }) {
  const gen = useId();
  const id = idProp ?? gen;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-admin-ink">{label}</label>
      <textarea
        id={id}
        rows={rows}
        maxLength={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-count`}
        className="w-full resize-y rounded-lg border border-admin-input-border bg-white p-2.5 text-[13px] text-admin-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue"
      />
      <div id={`${id}-count`} className="flex justify-between text-[12px] text-admin-muted">
        <span className={error ? "text-admin-fail-fg" : undefined}>{error ?? hint ?? `${min}–${max} characters`}</span>
        <span>{value.trim().length} / {max}</span>
      </div>
    </div>
  );
}

export const validReason = (v: string, min = 3, max = 500) => v.trim().length >= min && v.trim().length <= max;

/* ------------------------------------------------------------------- tabs */

export interface TabDef { key: string; label: string; badge?: number | null; badgeTone?: "danger" | "muted" }
export function AdminTabs({ tabs, value, onChange, label }: { tabs: TabDef[]; value: string; onChange: (k: string) => void; label: string }) {
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.key);
    setTimeout(() => document.getElementById(`tab-${next.key}`)?.focus(), 0);
  };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-admin-border">
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            id={`tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              "-mb-px flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue",
              on ? "border-admin-blue font-semibold text-admin-ink" : "border-transparent font-medium text-admin-muted hover:text-admin-ink",
            )}
          >
            {t.label}
            {t.badge !== undefined && t.badge !== null ? (
              <span className={cx("rounded-full px-1.5 py-px text-[11px] font-bold", t.badgeTone === "danger" && t.badge > 0 ? "bg-admin-danger text-white" : "bg-admin-divider text-admin-ink-2")}>{t.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ tables */

export interface Col<R> { key: string; header: React.ReactNode; align?: "right"; render: (r: R) => React.ReactNode; className?: string }

export function DataTable<R>({ columns, rows, rowKey, minWidth = 980, label, empty = "No results match these filters.", loading, rowClass }: { columns: Col<R>[]; rows: R[] | null; rowKey: (r: R) => string; minWidth?: number; label: string; empty?: string; loading?: boolean; rowClass?: (r: R) => string | undefined }) {
  return (
    <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full border-collapse text-[13px]" style={{ minWidth }}>
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="bg-admin-canvas text-left">
            {columns.map((c, i) => (
              <th key={c.key} scope="col" className={cx("py-2.5 pr-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-muted", i === 0 ? "pl-4" : "pl-2", c.align === "right" && "text-right", i === columns.length - 1 && "pr-4")}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={loading ? "opacity-60" : undefined}>
          {rows === null ? (
            <tr><td colSpan={columns.length}><Skeleton /></td></tr>
          ) : rows.length === 0 ? (
            <tr><td colSpan={columns.length}><EmptyState>{empty}</EmptyState></td></tr>
          ) : (
            rows.map((r) => (
              <tr key={rowKey(r)} className={cx("border-t border-admin-divider align-middle", rowClass?.(r))}>
                {columns.map((c, i) => (
                  <td key={c.key} className={cx("py-2.5 pr-2", i === 0 ? "pl-4" : "pl-2", c.align === "right" && "text-right", i === columns.length - 1 && "pr-4", c.className)}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage, onPageSize, sizes = [10, 25, 50] }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize?: (s: number) => void; sizes?: number[] }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  // Design: 1 2 3 … last. Window of two either side of the current page, always first and last, "…" for gaps.
  const shown = new Set<number>([1, pages]);
  for (let p = Math.max(1, page - 2); p <= Math.min(pages, page + 2); p++) shown.add(p);
  const nums = Array.from(shown).sort((a, b) => a - b);
  const b = "h-[30px] min-w-[30px] rounded-md border border-admin-border bg-white px-1 text-[13px] text-admin-ink hover:bg-admin-canvas disabled:cursor-not-allowed disabled:text-admin-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue";
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 border-t border-admin-divider px-4 py-3 text-[13px] text-admin-muted">
      {onPageSize ? (
        <span>
          <label htmlFor="rows-per-page">Rows per page</label>
          <select id="rows-per-page" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="ml-1.5 h-[30px] rounded-md border border-admin-input-border bg-white px-1.5 text-[13px] text-admin-ink">
            {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </span>
      ) : null}
      <span>{from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        <button type="button" className={b} aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
        {nums.map((p, k) => (
          <span key={p} className="contents">
            {k > 0 && p - nums[k - 1] > 1 ? <span className="px-1">…</span> : null}
            <button type="button" aria-label={`Page ${p}`} aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)} className={cx(b, p === page && "!border-0 !bg-admin-ink font-semibold !text-white")}>{p}</button>
          </span>
        ))}
        <button type="button" className={b} aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>›</button>
      </div>
    </nav>
  );
}

/* ----------------------------------------------------------- modal / drawer */

function useOverlay(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
    (focusables().find((f) => f.tagName !== "BUTTON" || f.getAttribute("data-close") === null) ?? el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab") {
        const f = focusables();
        if (f.length === 0) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}

const overlayBg = "fixed inset-0 z-50 flex bg-[rgba(16,27,53,0.45)]";
const overlayShadow = "shadow-[0_12px_32px_rgba(16,27,53,0.2)]";

export function Modal({ title, onClose, children, width = 460 }: { title: string; onClose: () => void; children: React.ReactNode; width?: number }) {
  const ref = useOverlay(onClose);
  const id = useId();
  return (
    <div className={cx(overlayBg, "items-center justify-center p-4")} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} style={{ width }} className={cx("max-h-[90vh] max-w-full overflow-y-auto rounded-2xl bg-white p-6", overlayShadow)}>
        <h2 id={id} className="m-0 mb-3 text-[18px] font-semibold text-admin-ink">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children, kicker }: { title: string; onClose: () => void; children: React.ReactNode; kicker?: string }) {
  const ref = useOverlay(onClose);
  const id = useId();
  return (
    <div className={cx(overlayBg, "justify-end")} onMouseDown={(e) => e.target === e.currentTarget && onClose()} data-testid="drawer-overlay">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={cx("flex h-full w-[480px] max-w-full flex-col gap-4 overflow-y-auto bg-white p-6", overlayShadow)}>
        <div className="flex items-start justify-between gap-3">
          <div>
            {kicker ? <div className="text-[12px] text-admin-muted">{kicker}</div> : null}
            <h2 id={id} className="m-0 break-all text-[20px] font-semibold text-admin-ink">{title}</h2>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="h-9 w-9 shrink-0 rounded-lg bg-admin-canvas text-[18px] text-admin-ink hover:bg-admin-divider focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ charts */

export const METHOD_COLOR: Record<string, string> = { UPI: "#315CF5", IMPS: "#101B35", NEFT: "#16B8A6", RTGS: "#F2A33A", OTHER: "#9AA3B5" };
export const METHOD_LABEL: Record<string, string> = { UPI: "UPI", IMPS: "IMPS", NEFT: "NEFT", RTGS: "RTGS", OTHER: "Other" };

function niceMax(v: number) {
  if (v <= 0) return 400_00;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 4 ? 4 : n <= 8 ? 8 : 10;
  return step * pow;
}

export function LineChart({ days, series, label }: { days: string[]; series: { method: string; valuePaise: number[] }[]; label: string }) {
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.valuePaise)));
  const x = (i: number) => 76 + (i * (720 - 76 - 12)) / Math.max(1, days.length - 1);
  const y = (v: number) => 190 - (v / max) * 180;
  const ticks = [0, 1, 2, 3, 4].map((i) => (max * i) / 4);
  return (
    <svg viewBox="0 0 720 220" className="h-auto w-full" role="img" aria-label={label}>
      <g fontFamily="Inter, sans-serif" fontSize="11" fill="#5A6478">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1="76" y1={y(t)} x2="720" y2={y(t)} stroke={i === 0 ? "#CBD3E1" : "#EEF1F7"} />
            <text x="70" y={y(t) + 4} textAnchor="end">{formatMoney(Math.round(t))}</text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.method} d={s.valuePaise.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(v)}`).join(" ")} fill="none" stroke={METHOD_COLOR[s.method] ?? "#9AA3B5"} strokeWidth="2.5" strokeLinejoin="round" />
        ))}
        {days.map((d, i) => (
          <text key={d} x={x(i)} y="210" textAnchor={i === days.length - 1 ? "end" : "middle"}>{d.slice(8)}/{d.slice(5, 7)}</text>
        ))}
      </g>
    </svg>
  );
}

export function BarChart({ bars, label }: { bars: { label: string; value: number; partial?: boolean; highlight?: boolean }[]; label: string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const w = 400 / bars.length;
  return (
    <svg viewBox="0 0 400 180" className="h-auto w-full" role="img" aria-label={label}>
      <g fontFamily="Inter, sans-serif" fontSize="11" fill="#5A6478">
        <line x1="0" y1="150" x2="400" y2="150" stroke="#CBD3E1" />
        {bars.map((b, i) => {
          const h = Math.max(b.value > 0 ? 4 : 0, (b.value / max) * 100);
          const bw = Math.min(44, w - 12);
          const cxv = i * w + w / 2;
          return (
            <g key={b.label}>
              <rect x={cxv - bw / 2} y={150 - h} width={bw} height={h} rx="4" fill={b.highlight ? "#315CF5" : "#9DB4FF"} opacity={b.partial ? 0.6 : 1} />
              <text x={cxv} y={150 - h - 6} textAnchor="middle" fill="#101B35" fontWeight={b.highlight ? 600 : 400}>{b.value}</text>
              <text x={cxv} y="168" textAnchor="middle">{b.label}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function ProgressBar({ pct, color = "#16B8A6", height = 6, label }: { pct: number; color?: string; height?: number; label?: string }) {
  return (
    <div role="img" aria-label={label} className="overflow-hidden rounded-full bg-admin-border" style={{ height }}>
      <div className="h-full" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
    </div>
  );
}

export function Initials({ name, size = 32, soft }: { name: string; size?: number; soft?: boolean }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return (
    <span aria-hidden="true" style={{ width: size, height: size, fontSize: size >= 48 ? 18 : 12 }} className={cx("flex shrink-0 items-center justify-center rounded-full font-bold", soft ? "bg-admin-blue-soft text-admin-blue-ink" : "bg-admin-teal text-admin-ink")}>
      {ini}
    </span>
  );
}

/** Customer name + number cell used across tables. */
export function CustomerCell({ c, link = true }: { c: { id: string; name: string; customerNumber: string | null }; link?: boolean }) {
  const { can } = useAdmin();
  return (
    <div>
      <div className="font-medium text-admin-ink">
        {link && can("customers.view") ? <Link href={`/admin/customers/${c.id}`} className="text-admin-ink no-underline hover:underline">{c.name}</Link> : c.name}
      </div>
      <div className="text-[11px] text-admin-muted">{c.customerNumber ?? "—"}</div>
    </div>
  );
}
