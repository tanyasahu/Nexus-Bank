/**
 * Pure deposit arithmetic (cards-loans-deposits TD §6 "Deposit accrual", §7
 * "Premature payout"; ADR-0024 §2, §5, §7, §8). Integer arithmetic only.
 *
 * Dates are "day numbers": whole days since 1970-01-01 for an IST business
 * date. Date-only DB fields are stored at 00:00 UTC of that IST date (TD §1),
 * so `storedDate(day)` / `dayFromStored(date)` convert losslessly.
 */
import type { DepositProduct, InterestPayout } from '@prisma/client';

export type Day = number;
const DAY_MS = 86_400_000;
const IST_MS = 19_800_000; // +05:30

export const dayFromIstInstant = (d: Date): Day => Math.floor((d.getTime() + IST_MS) / DAY_MS);
export const dayFromStored = (d: Date): Day => Math.floor(d.getTime() / DAY_MS);
export const storedDate = (day: Day) => new Date(day * DAY_MS);
/** 00:00 IST of business date `day`, as a UTC instant. */
export const istStart = (day: Day) => new Date(day * DAY_MS - IST_MS);
export const ymd = (day: Day) => storedDate(day).toISOString().slice(0, 10);
export function parseYmd(s: string): Day {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Bad date ${s}`);
  return dayFromStored(new Date(`${s}T00:00:00Z`));
}

const parts = (day: Day) => {
  const d = storedDate(day);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), dd: d.getUTCDate() };
};
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const fromParts = (y: number, m: number, dd: number) => dayFromStored(new Date(Date.UTC(y, m, dd)));

export function addMonthsClamped(day: Day, n: number): Day {
  const { y, m, dd } = parts(day);
  const target = new Date(Date.UTC(y, m + n, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth();
  return fromParts(ty, tm, Math.min(dd, lastDayOfMonth(ty, tm)));
}

export function isQuarterEnd(day: Day): boolean {
  const { y, m, dd } = parts(day);
  return (m === 2 || m === 5 || m === 8 || m === 11) && dd === lastDayOfMonth(y, m);
}

/** Calendar quarter label of a quarter-end date: Q1 = Jan–Mar. */
export const quarterLabel = (day: Day) => `Q${Math.floor(parts(day).m / 3) + 1}`;

/** 1 Apr starting the Indian financial year that contains `day`. */
export function fyStartDay(day: Day): Day {
  const { y, m } = parts(day);
  return fromParts(m >= 3 ? y : y - 1, 3, 1);
}

/** THE per-day accrual (TD §6): floor(balance × rateBps / 3650) milli-paise; 365-day year always. */
export const dayAccrualMilliPaise = (balancePaise: bigint, rateBps: number): bigint =>
  balancePaise <= 0n || rateBps <= 0 ? 0n : (balancePaise * BigInt(rateBps)) / 3650n;

export interface BalanceEvent {
  /** IST business date of the posting's valueDate. */
  day: Day;
  amountPaise: bigint;
}

/** balance(d) = Σ postings with valueDate < istStart(d + 1), i.e. event day ≤ d. */
export const balanceOn = (events: BalanceEvent[], day: Day) =>
  events.reduce((s, e) => (e.day <= day ? s + e.amountPaise : s), 0n);

export interface AccrualPost {
  quarterEnd: Day;
  amountPaise: bigint;
  /** accruedMilliPaise remaining after this post (the cursor value saved with it). */
  accruedAfter: bigint;
}

/**
 * The one accrual loop shared by the scheduler job, the projection and the
 * premature recomputation. Accrues days fromDay..toDay inclusive; on each
 * quarter end posts floor(accrued/1000). With `capitalise`, the post becomes a
 * balance event on q + 1 (valueDate istStart(q + 1)); otherwise it is paid out.
 */
export function runAccrual(o: {
  events: BalanceEvent[];
  fromDay: Day;
  toDay: Day;
  rateBps: number;
  accruedMilliPaise: bigint;
  capitalise: boolean;
}): { posts: AccrualPost[]; accruedMilliPaise: bigint } {
  const events = [...o.events].sort((a, b) => a.day - b.day);
  let accrued = o.accruedMilliPaise;
  let balance = 0n;
  let i = 0;
  const posts: AccrualPost[] = [];
  const pending: BalanceEvent[] = []; // capitalisations simulated within this run
  for (let d = o.fromDay; d <= o.toDay; d++) {
    while (i < events.length && events[i].day <= d) balance += events[i++].amountPaise;
    for (let k = pending.length - 1; k >= 0; k--) {
      if (pending[k].day <= d) {
        balance += pending[k].amountPaise;
        pending.splice(k, 1);
      }
    }
    accrued += dayAccrualMilliPaise(balance, o.rateBps);
    if (isQuarterEnd(d)) {
      const amount = accrued / 1000n;
      accrued -= amount * 1000n;
      if (amount > 0n) {
        posts.push({ quarterEnd: d, amountPaise: amount, accruedAfter: accrued });
        if (o.capitalise) pending.push({ day: d + 1, amountPaise: amount });
      }
    }
  }
  return { posts, accruedMilliPaise: accrued };
}

/**
 * Projection (TD §6). Replays runAccrual over [openedOn, maturityDay) and
 * adds floor(remaining/1000) as final interest. RD: instalment k counts from
 * its due date. `events` overrides the funding (premature: actual postings).
 */
export function projectDeposit(o: {
  product: DepositProduct;
  payout: InterestPayout;
  amountPaise: bigint; // FD amount or RD instalment
  openedOn: Day;
  maturityDay: Day;
  rateBps: number;
  instalments?: number;
  events?: BalanceEvent[];
}) {
  const events =
    o.events ??
    (o.product === 'RECURRING'
      ? Array.from({ length: o.instalments ?? 0 }, (_, k) => ({ day: rdDueDay(o.openedOn, k + 1), amountPaise: o.amountPaise }))
      : [{ day: o.openedOn, amountPaise: o.amountPaise }]);
  const principalPaise = events.reduce((s, e) => s + e.amountPaise, 0n);
  const capitalise = o.payout === 'CUMULATIVE';
  const run = runAccrual({ events, fromDay: o.openedOn, toDay: o.maturityDay - 1, rateBps: o.rateBps, accruedMilliPaise: 0n, capitalise });
  const finalInterestPaise = run.accruedMilliPaise / 1000n;
  const quarterly = run.posts.reduce((s, p) => s + p.amountPaise, 0n);
  const interestPaise = quarterly + finalInterestPaise;
  const payouts = capitalise
    ? []
    : [
        ...run.posts.map((p) => ({ day: p.quarterEnd, amountPaise: p.amountPaise })),
        ...(finalInterestPaise > 0n ? [{ day: o.maturityDay, amountPaise: finalInterestPaise }] : []),
      ];
  return {
    principalPaise,
    interestPaise,
    finalInterestPaise,
    posts: run.posts,
    payouts,
    maturityPaise: capitalise ? principalPaise + interestPaise : principalPaise,
  };
}

// ---------------------------------------------------------------- slabs (ADR-0024 §2)

export const FD_SLABS = [
  { fromDays: 7, toDays: 45, rateBps: 625 },
  { fromDays: 46, toDays: 179, rateBps: 650 },
  { fromDays: 180, toDays: 364, rateBps: 675 },
  { fromDays: 365, toDays: 729, rateBps: 700 },
  { fromDays: 730, toDays: 1094, rateBps: 725 },
  { fromDays: 1095, toDays: 3653, rateBps: 710 },
];
export const RD_SLABS = [
  { fromMonths: 6, toMonths: 11, rateBps: 675 },
  { fromMonths: 12, toMonths: 23, rateBps: 700 },
  { fromMonths: 24, toMonths: 35, rateBps: 725 },
  { fromMonths: 36, toMonths: 120, rateBps: 710 },
];
export const TAX_SAVER_RATE_BPS = 700;

export const fdSlabBps = (days: number) => FD_SLABS.find((s) => days >= s.fromDays && days <= s.toDays)?.rateBps ?? null;
export const rdSlabBps = (months: number) => RD_SLABS.find((s) => months >= s.fromMonths && months <= s.toMonths)?.rateBps ?? null;

// ---------------------------------------------------------------- dates

export const fdMaturityDay = (openedOn: Day, months: number, days: number) => addMonthsClamped(openedOn, months) + days;
export const rdMaturityDay = (openedOn: Day, count: number) => addMonthsClamped(openedOn, count);

/** ADR-0024 §7: #1 on opening; then monthly on the opening day, the 28th if opened on the 29th–31st. */
export function rdDueDay(openedOn: Day, seq: number): Day {
  if (seq === 1) return openedOn;
  const { y, m, dd } = parts(openedOn);
  const t = new Date(Date.UTC(y, m + seq - 1, 1));
  return fromParts(t.getUTCFullYear(), t.getUTCMonth(), Math.min(dd, 28));
}

/** Whole calendar months m with addMonthsClamped(opened, m) ≤ today. */
export function monthsHeld(openedOn: Day, today: Day): number {
  let m = 0;
  while (addMonthsClamped(openedOn, m + 1) <= today) m++;
  return m;
}

// ---------------------------------------------------------------- premature (TD §7)

export const PREMATURE_PENALTY_BPS = 100;

export function prematureRateBps(product: DepositProduct, openedOn: Day, today: Day): number {
  const daysHeld = today - openedOn;
  if (daysHeld < 7) return 0;
  const months = monthsHeld(openedOn, today);
  const slab = product === 'RECURRING' && months >= 6 ? rdSlabBps(months) : fdSlabBps(daysHeld);
  return Math.max(0, (slab ?? 0) - PREMATURE_PENALTY_BPS);
}

/** X = I' − (credited + paidOut); a negative X is recovered from the deposit, clamped to its balance. */
export function prematureSettlement(o: { balancePaise: bigint; creditedPaise: bigint; paidOutPaise: bigint; recomputedPaise: bigint }) {
  let x = o.recomputedPaise - (o.creditedPaise + o.paidOutPaise);
  if (x < 0n && -x > o.balancePaise) x = -o.balancePaise;
  return { adjustmentPaise: x, payoutPaise: o.balancePaise + x };
}
