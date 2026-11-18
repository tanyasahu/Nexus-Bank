/** Admin console formatters (TD module 06 §1: full rupees, en-IN grouping, IST). */

const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹4,12,300 (paise shown only when non-zero). Negative values get a leading minus. */
export function formatMoney(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  const abs = Math.abs(paise);
  const body = abs % 100 === 0 ? whole.format(abs / 100) : withPaise.format(abs / 100);
  return `${paise < 0 ? "−" : ""}₹${body}`;
}

export const formatNumber = (n: number) => whole.format(n);

export function formatRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  return `${(bps / 100).toFixed(2)}%`;
}

const IST = "Asia/Kolkata";

function parts(d: Date, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: IST, ...opts }).format(d);
}

/** "12 Nov 2026" from an ISO instant or a "YYYY-MM-DD" date. */
export function formatDateOnly(v: string | null | undefined): string {
  if (!v) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split("-").map(Number);
    return `${String(d).padStart(2, "0")} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
  }
  return parts(new Date(v), { day: "2-digit", month: "short", year: "numeric" });
}

/** "12 Nov 2026, 10:42" in IST. */
export function formatIst(v: string | null | undefined, withSeconds = false): string {
  if (!v) return "—";
  const d = new Date(v);
  return `${parts(d, { day: "2-digit", month: "short", year: "numeric" })}, ${parts(d, {
    hour: "2-digit", minute: "2-digit", ...(withSeconds ? { second: "2-digit" } : {}), hour12: false,
  })}`;
}

/** "12 Nov, 10:42:07" (audit table). */
export function formatAuditTime(v: string): string {
  const d = new Date(v);
  return `${parts(d, { day: "2-digit", month: "short" })}, ${parts(d, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}`;
}

export function formatClock(v: string, withSeconds = false): string {
  return parts(new Date(v), { hour: "2-digit", minute: "2-digit", ...(withSeconds ? { second: "2-digit" } : {}), hour12: false });
}

/** "3 min ago" up to 24 h, then a date; "—" when none. */
export function formatRelative(v: string | null | undefined, now = Date.now()): string {
  if (!v) return "—";
  const diff = now - new Date(v).getTime();
  if (diff < 0 || diff >= 24 * 3600_000) return formatDateOnly(v);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  return `${h} h ago`;
}

/** "2 d 4 h" from whole hours. */
export function formatAge(hours: number): string {
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
}

export function maskTail(n: string): string {
  return `•• ${n.slice(-4)}`;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1] + (y ? "" : "");
}

export function sentence(code: string): string {
  const s = code.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Active", DEBIT_FROZEN: "Debit freeze", TOTAL_FROZEN: "Total freeze", CLOSED: "Closed",
};
export const KYC_LABEL: Record<string, string> = {
  APPROVED: "Verified", PENDING_REVIEW: "Pending", ADDITIONAL_INFO_REQUESTED: "Info requested", REJECTED: "Rejected",
  IN_PROGRESS: "In progress", NOT_STARTED: "Not started",
};
export const TIER_LABEL: Record<string, string> = { CLASSIC: "Classic", PRIVILEGE: "Privilege", WEALTH: "Wealth" };
export const ACCOUNT_TYPE_LABEL: Record<string, string> = { SAVINGS: "Savings", CURRENT: "Current", SALARY: "Salary" };
export const DEPOSIT_LABEL: Record<string, string> = { REGULAR_FD: "Fixed deposit", TAX_SAVER_FD: "Tax-saver FD", RECURRING: "Recurring" };
