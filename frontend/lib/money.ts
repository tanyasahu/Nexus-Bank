/**
 * Money is integer paise end to end (ADR-0014); this is the only place it
 * becomes ₹ text. Indian digit grouping, as in the design ("12,48,560.42").
 */

const grouping = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const groupingWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function formatINR(
  paise: number,
  opts: { sign?: boolean; hide?: boolean; whole?: boolean; symbol?: boolean } = {},
): string {
  const { sign = false, hide = false, whole = false, symbol = true } = opts;
  if (hide) return `${symbol ? "₹" : ""}••••••`;
  const abs = Math.abs(paise) / 100;
  const body = (whole ? groupingWhole : grouping).format(abs);
  const prefix = paise < 0 ? "−" : sign && paise > 0 ? "+" : "";
  return `${prefix}${symbol ? "₹" : ""}${body}`;
}

/** Compact axis labels: 1.8L, 60K, 2.4Cr. */
export function formatCompact(paise: number): string {
  const r = Math.abs(paise) / 100;
  if (r >= 1_00_00_000) return `${+(r / 1_00_00_000).toFixed(1)}Cr`;
  if (r >= 1_00_000) return `${+(r / 1_00_000).toFixed(1)}L`;
  if (r >= 1_000) return `${+(r / 1_000).toFixed(0)}K`;
  return `${Math.round(r)}`;
}

/** "₹1,250.50" or "1250.5" → paise. Returns null for invalid input. */
export function parseRupeesToPaise(input: string): number | null {
  const clean = input.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

export function formatDate(iso: string | Date, withTime = false): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Asia/Kolkata",
  });
}

export function newIdempotencyKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
