import { istStartOfDay } from '../../banking/common/money';

/** Pure helpers for the dashboard (ADR-0033; TD §5.1). All dates are IST business dates. */

export const METHOD_GROUPS = ['UPI', 'IMPS', 'NEFT', 'RTGS', 'OTHER'] as const;
export type MethodGroup = (typeof METHOD_GROUPS)[number];

export const methodGroup = (mode: string): MethodGroup =>
  mode === 'UPI' || mode === 'IMPS' || mode === 'NEFT' || mode === 'RTGS' ? mode : 'OTHER';

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const successRatePct = (succeeded: number, failed: number): number | null =>
  succeeded + failed === 0 ? null : round2((100 * succeeded) / (succeeded + failed));

const DAY = 24 * 3600_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** The last `n` business dates ending at `today`, oldest first. */
export const lastNDates = (today: string, n: number): string[] => Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));

/** Instant at IST midnight starting the given business date. */
export const istStart = (date: string) => istStartOfDay(new Date(`${date}T12:00:00+05:30`));

/** Half-open [gte, lt) instants of an IST calendar month "YYYY-MM". */
export function monthWindow(month: string) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { gte: istStart(`${month}-01`), lt: istStart(`${next}-01`) };
}

/** The `n` calendar months ending with the one containing `today`; the last is partial. */
export function lastMonths(today: string, n: number): Array<{ month: string; partial: boolean }> {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const idx = y * 12 + (m - 1) - (n - 1 - i);
    const yy = Math.floor(idx / 12);
    const mm = (idx % 12) + 1;
    return { month: `${yy}-${String(mm).padStart(2, '0')}`, partial: i === n - 1 };
  });
}
