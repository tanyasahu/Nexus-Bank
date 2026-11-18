"use client";

import type { ActivityItem } from "@/lib/banking-api";
import { formatDate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Money, StatusPill } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

/** Account activity rows: a table on desktop, stacked rows on mobile (design p.254–323). */
export function ActivityTable({ items, showBalance = true, accountLabel }: { items: ActivityItem[]; showBalance?: boolean; accountLabel?: (id: string) => string | undefined }) {
  return (
    <>
      <table className="hidden md:table w-full text-small">
        <thead>
          <tr className="text-left text-body-secondary border-b border-border">
            <th scope="col" className="py-2 pr-3 font-medium">Date</th>
            <th scope="col" className="py-2 pr-3 font-medium">Description</th>
            <th scope="col" className="py-2 pr-3 font-medium">Reference</th>
            <th scope="col" className="py-2 pr-3 font-medium">Status</th>
            <th scope="col" className="py-2 pr-3 font-medium text-right">Amount</th>
            {showBalance && <th scope="col" className="py-2 font-medium text-right">Balance</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id} className="border-b border-border last:border-0 align-top">
              <td className="py-3 pr-3 whitespace-nowrap">
                <div className="text-ink-900">{formatDate(t.date)}</div>
                <div className="text-body-secondary">{time(t.date)}</div>
              </td>
              <td className="py-3 pr-3">
                <div className="text-ink-900 font-medium">{t.description}</div>
                <div className="text-body-secondary">
                  {t.narration}
                  {accountLabel?.(t.accountId) && ` · ${accountLabel(t.accountId)}`}
                </div>
              </td>
              <td className="py-3 pr-3 font-mono text-ink-700 break-all">{t.reference}</td>
              <td className="py-3 pr-3"><StatusPill status={t.status} /></td>
              <td className={cn("py-3 pr-3 text-right font-semibold whitespace-nowrap", t.amountPaise > 0 ? "text-success" : "text-ink-900", t.status === "FAILED" && "line-through text-body-secondary")}>
                <Money paise={t.amountPaise} sign />
              </td>
              {showBalance && (
                <td className="py-3 text-right text-ink-700 whitespace-nowrap">
                  {t.balanceAfterPaise === null ? "—" : <Money paise={t.balanceAfterPaise} />}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="md:hidden divide-y divide-border">
        {items.map((t) => (
          <li key={t.id} className="py-3 flex gap-3 justify-between">
            <div className="min-w-0">
              <p className="text-body font-medium text-ink-900 truncate">{t.description}</p>
              <p className="text-small text-body-secondary">
                {formatDate(t.date)} {time(t.date)} · {t.narration}
              </p>
              <p className="text-small text-body-secondary font-mono break-all">{t.reference}</p>
            </div>
            <div className="text-right shrink-0 space-y-1">
              <p className={cn("text-body font-semibold", t.amountPaise > 0 ? "text-success" : "text-ink-900", t.status === "FAILED" && "line-through text-body-secondary")}>
                <Money paise={t.amountPaise} sign />
              </p>
              <StatusPill status={t.status} />
              {showBalance && t.balanceAfterPaise !== null && (
                <p className="text-small text-body-secondary">
                  Bal <Money paise={t.balanceAfterPaise} />
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const a = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const b = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 pt-4 text-small text-body-secondary">
      <p>Showing {a}–{b} of {total}</p>
      <div className="flex items-center gap-3">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Prev</Button>
        <span aria-current="page" className="text-ink-900 font-medium">{page}</span>
        {pages > 1 && <span>of {pages}</span>}
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next ›</Button>
      </div>
    </nav>
  );
}

export const ACTIVITY_FILTERS = [
  { value: "all", label: "All" },
  { value: "credit", label: "Credits" },
  { value: "debit", label: "Debits" },
  { value: "reversed", label: "Reversed" },
] as const;

export function TypeFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label="Transaction type" className="inline-flex max-w-full flex-wrap rounded-control bg-canvas p-1 gap-1">
      {ACTIVITY_FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          aria-pressed={value === f.value}
          onClick={() => onChange(f.value)}
          className={cn("rounded-control px-3 py-1.5 text-small font-medium", value === f.value ? "bg-white text-ink-900 shadow-e1" : "text-slate-600")}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

export function DateRange({ from, to, onChange, idPrefix }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void; idPrefix: string }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-from`}>From</Label>
        <Input id={`${idPrefix}-from`} type="date" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-to`}>To</Label>
        <Input id={`${idPrefix}-to`} type="date" value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
      </div>
    </div>
  );
}

/** YYYY-MM-DD in IST, for date inputs and API filters. */
export function isoDay(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export const TYPE_LABEL: Record<string, string> = { SAVINGS: "Savings", CURRENT: "Current", SALARY: "Salary" };
export const TIER_LABEL: Record<string, string> = { CLASSIC: "Classic", PRIVILEGE: "Privilege", WEALTH: "Wealth" };
export const rate = (bps: number) => `${(bps / 100).toFixed(2)}%`;
