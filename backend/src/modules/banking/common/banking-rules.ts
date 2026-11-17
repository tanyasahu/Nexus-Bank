import * as crypto from 'crypto';

/** Daily simple interest in milli-paise (ADR-0016 §1). Floored. */
export function accrueMilliPaise(balancePaise: bigint, rateBps: number, days: number): bigint {
  if (balancePaise <= 0n || rateBps <= 0 || days <= 0) return 0n;
  // balance × (bps/10000) × days/365 × 1000 milli-paise
  return (balancePaise * BigInt(rateBps) * BigInt(days) * 1000n) / (10_000n * 365n);
}

/** Quarter end (31 Mar, 30 Jun, 30 Sep, 31 Dec) on or after the given UTC date. */
export function quarterEndOnOrAfter(date: Date): Date {
  const y = date.getUTCFullYear();
  const ends = [
    new Date(Date.UTC(y, 2, 31)),
    new Date(Date.UTC(y, 5, 30)),
    new Date(Date.UTC(y, 8, 30)),
    new Date(Date.UTC(y, 11, 31)),
  ];
  const day = Date.UTC(y, date.getUTCMonth(), date.getUTCDate());
  return ends.find((e) => e.getTime() >= day) ?? new Date(Date.UTC(y + 1, 2, 31));
}

/** Next run of a recurring schedule, keeping time of day, clamped to month end. */
export function nextRunDate(current: Date, frequency: 'MONTHLY' | 'QUARTERLY', dayOfMonth: number): Date {
  const step = frequency === 'MONTHLY' ? 1 : 3;
  const y = current.getUTCFullYear();
  const m = current.getUTCMonth() + step;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(y, m, Math.min(dayOfMonth, lastDay), current.getUTCHours(), current.getUTCMinutes(), current.getUTCSeconds()),
  );
}

/** 4 letters, '0', then 6 letters/digits — "Enter an 11-character IFSC. 5th character must be 0." */
export function isValidIfsc(ifsc: string): boolean {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(ifsc.trim());
}

export function isValidUpiId(upiId: string): boolean {
  return /^[a-z0-9._-]{2,}@[a-z]{2,}$/i.test(upiId.trim());
}

export type Tier = 'CLASSIC' | 'PRIVILEGE' | 'WEALTH';

export function tierFor(totalRelationshipPaise: bigint): Tier {
  if (totalRelationshipPaise >= 50_00_000n * 100n) return 'WEALTH';
  if (totalRelationshipPaise >= 10_00_000n * 100n) return 'PRIVILEGE';
  return 'CLASSIC';
}

/** Deterministic sandbox bill between ₹200 and ₹5,000 — no real biller is contacted (SOW §7). */
export function billAmountPaise(billerId: string, consumerNumber: string): bigint {
  const n = crypto.createHash('sha256').update(`${billerId}:${consumerNumber}`).digest().readUInt32BE(0);
  const rupeesInt = 200 + (n % 4_801);
  return BigInt(rupeesInt) * 100n;
}
