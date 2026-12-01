/**
 * Pure card rules — no I/O. Cards-loans-deposits TD §5.2, §6 job 6, §7;
 * ADR-0019 (controls, PIN, numbers), ADR-0020 (check order, statements,
 * minimum due, "to pay"), ADR-0021 §2 (card recommendation).
 */
import { randomInt } from 'crypto';

export type CardKindT = 'DEBIT' | 'CREDIT';
export type ChannelT = 'ATM' | 'POS' | 'ONLINE' | 'CONTACTLESS';
export type ChannelKey = 'atm' | 'pos' | 'online' | 'contactless';
export type Limits = Record<ChannelKey, bigint>;

const R = (rupees: number) => BigInt(rupees) * 100n;

export const CHANNEL_KEY: Record<ChannelT, ChannelKey> = { ATM: 'atm', POS: 'pos', ONLINE: 'online', CONTACTLESS: 'contactless' };

/** ₹1,000 steps for every daily limit (ADR-0019 §3; TD §5.2 LIMIT_STEP = 100000 paise). */
export const LIMIT_STEP_PAISE = R(1_000);
/** At most ₹5,000 per contactless transaction (ADR-0019 §3). */
export const CONTACTLESS_TXN_CAP_PAISE = R(5_000);

const DEBIT_DEFAULTS: Limits = { atm: R(50_000), pos: R(100_000), online: R(100_000), contactless: R(10_000) };
const DEBIT_MAX: Limits = { atm: R(100_000), pos: R(500_000), online: R(500_000), contactless: R(50_000) };

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** ADR-0020 §7: credit — ATM 0; POS/online ₹1,00,000 and contactless ₹10,000, or the credit limit if lower. */
export function defaultLimits(kind: CardKindT, creditLimitPaise: bigint | null): Limits {
  if (kind === 'DEBIT') return { ...DEBIT_DEFAULTS };
  const cl = creditLimitPaise ?? 0n;
  return { atm: 0n, pos: min(DEBIT_DEFAULTS.pos, cl), online: min(DEBIT_DEFAULTS.online, cl), contactless: min(DEBIT_DEFAULTS.contactless, cl) };
}

/** ADR-0019 §3 (debit); ADR-0020 §7 (credit: ATM 0, others = credit limit). */
export function maxLimits(kind: CardKindT, creditLimitPaise: bigint | null): Limits {
  if (kind === 'DEBIT') return { ...DEBIT_MAX };
  const cl = creditLimitPaise ?? 0n;
  return { atm: 0n, pos: cl, online: cl, contactless: cl };
}

/** First failing code across the patched channels: ATM_NOT_SUPPORTED, then range, then step. */
export function validateLimits(kind: CardKindT, patch: Partial<Limits>, max: Limits): 'ATM_NOT_SUPPORTED' | 'LIMIT_OUT_OF_RANGE' | 'LIMIT_STEP' | null {
  if (kind === 'CREDIT' && patch.atm !== undefined && patch.atm !== 0n) return 'ATM_NOT_SUPPORTED';
  const set = (Object.keys(patch) as ChannelKey[]).filter((k) => patch[k] !== undefined);
  for (const k of set) if (patch[k]! < 0n || patch[k]! > max[k]) return 'LIMIT_OUT_OF_RANGE';
  for (const k of set) if (patch[k]! % LIMIT_STEP_PAISE !== 0n) return 'LIMIT_STEP';
  return null;
}

/** ADR-0019 §5: exactly 4 digits, not all the same, not a straight ascending/descending run; then both entries match. */
export function pinError(newPin: unknown, confirmPin: unknown): 'PIN_INVALID' | 'PIN_MISMATCH' | null {
  if (typeof newPin !== 'string' || !/^\d{4}$/.test(newPin)) return 'PIN_INVALID';
  const d = [...newPin].map(Number);
  if (d.every((x) => x === d[0])) return 'PIN_INVALID';
  const steps = [d[1] - d[0], d[2] - d[1], d[3] - d[2]];
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'PIN_INVALID';
  if (newPin !== confirmPin) return 'PIN_MISMATCH';
  return null;
}

export interface CardRuleState {
  kind: CardKindT;
  status: 'ACTIVE' | 'LOCKED' | 'BLOCKED';
  onlineEnabled: boolean;
  internationalEnabled: boolean;
  contactlessEnabled: boolean;
  limits: Limits;
}

export type StaticDeclineCode =
  | 'CARD_BLOCKED'
  | 'CARD_LOCKED'
  | 'ATM_NOT_SUPPORTED'
  | 'CHANNEL_DISABLED'
  | 'INTERNATIONAL_DISABLED'
  | 'CONTACTLESS_TXN_CAP';

/** Checks 1–6 of the ONE order (TD §5.2 = ADR-0020 §3). Checks 7–8 run under the card lock. */
export function purchaseCheck(card: CardRuleState, req: { channel: ChannelT; amountPaise: bigint; international: boolean }): StaticDeclineCode | null {
  if (card.status === 'BLOCKED') return 'CARD_BLOCKED';
  if (card.status === 'LOCKED') return 'CARD_LOCKED';
  if (card.kind === 'CREDIT' && req.channel === 'ATM') return 'ATM_NOT_SUPPORTED';
  if (req.channel === 'ONLINE' && !card.onlineEnabled) return 'CHANNEL_DISABLED';
  if (req.channel === 'CONTACTLESS' && !card.contactlessEnabled) return 'CHANNEL_DISABLED';
  if (card.limits[CHANNEL_KEY[req.channel]] === 0n) return 'CHANNEL_DISABLED';
  if (req.international && !card.internationalEnabled) return 'INTERNATIONAL_DISABLED';
  if (req.channel === 'CONTACTLESS' && req.amountPaise > CONTACTLESS_TXN_CAP_PAISE) return 'CONTACTLESS_TXN_CAP';
  return null;
}

/** Check 7. */
export function dailyLimitCheck(limitPaise: bigint, usedTodayPaise: bigint, amountPaise: bigint): 'DAILY_LIMIT_EXCEEDED' | null {
  return usedTodayPaise + amountPaise > limitPaise ? 'DAILY_LIMIT_EXCEEDED' : null;
}

export const DECLINE_TEXT: Record<string, string> = {
  CARD_BLOCKED: 'This card is blocked.',
  CARD_LOCKED: 'This card is locked. Unlock it to use it.',
  ATM_NOT_SUPPORTED: 'Cash withdrawals aren’t available on credit cards.',
  CHANNEL_DISABLED: 'This type of payment is turned off for this card.',
  INTERNATIONAL_DISABLED: 'International payments are turned off for this card.',
  CONTACTLESS_TXN_CAP: 'Contactless payments are limited to ₹5,000 each.',
  DAILY_LIMIT_EXCEEDED: 'This would go over today’s limit for this type of payment.',
  INSUFFICIENT_FUNDS: 'Not enough money in the linked account.',
  CREDIT_LIMIT_EXCEEDED: 'This would go over your available credit.',
  ACCOUNT_RESTRICTED: 'Card declined: account restricted',
};

/** ADR-0020 §4: max(5% rounded up to the rupee, ₹200), never above the balance. */
export function minimumDue(balancePaise: bigint): bigint {
  const fivePct = balancePaise * 5n; // in 1/100 paise
  const rupeesCeil = (fivePct + 10_000n - 1n) / 10_000n; // ceil(balance × 5% / 100 paise)
  const due = rupeesCeil * 100n > R(200) ? rupeesCeil * 100n : R(200);
  return due > balancePaise ? balancePaise : due;
}

// ---------------------------------------------------------------- IST dates (TD §1)

/** 00:00 IST of a business date "YYYY-MM-DD", as a UTC instant. */
export const istDayStart = (date: string) => new Date(Date.parse(`${date}T00:00:00+05:30`));
/** Date-only DB value: 00:00 UTC of the date. */
export const dateOnly = (date: string) => new Date(`${date}T00:00:00.000Z`);
export const dateStr = (d: Date) => d.toISOString().slice(0, 10);

export function addMonthsDate(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, d));
  return dateStr(t);
}

const lastDay = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return dateStr(new Date(Date.UTC(y, m, 0)));
};
const nextMonth = (ym: string) => addMonthsDate(`${ym}-01`, 1).slice(0, 7);

/** ADR-0020 §4: the period is calendar month M; statement on the 1st of M+1, due on the 20th of M+1. */
export function statementPeriod(ym: string) {
  const next = nextMonth(ym);
  return { periodStart: `${ym}-01`, periodEnd: lastDay(ym), statementDate: `${next}-01`, dueDate: `${next}-20` };
}

/** Months not yet stated whose statementDate ≤ today, from the opening month (or the month after the last stated one). */
export function statementMonthsDue(openedMonth: string, lastStatedMonth: string | null, today: string): string[] {
  const out: string[] = [];
  let ym = lastStatedMonth ? nextMonth(lastStatedMonth) : openedMonth;
  while (statementPeriod(ym).statementDate <= today) {
    out.push(ym);
    ym = nextMonth(ym);
  }
  return out;
}

/** TD §7: max(0, latest statement balance − card payments since its statement date). */
export const toPayPaise = (statementBalancePaise: bigint, paidSincePaise: bigint) =>
  statementBalancePaise > paidSincePaise ? statementBalancePaise - paidSincePaise : 0n;

export function statementStatus(
  s: { statementBalancePaise: bigint; minimumDuePaise: bigint; dueDate: string },
  paidSincePaise: bigint,
  today: string,
): 'PAID' | 'PARTIAL' | 'UNPAID' | 'OVERDUE' {
  if (paidSincePaise >= s.statementBalancePaise) return 'PAID';
  if (s.dueDate < today && paidSincePaise < s.minimumDuePaise) return 'OVERDUE';
  return paidSincePaise > 0n ? 'PARTIAL' : 'UNPAID';
}

// ---------------------------------------------------------------- numbers

/** ADR-0019 §2: 4 random digits, re-drawn if equal to another non-blocked card's of the same customer. */
export function pickPanLast4(taken: Set<string>, draw: () => string = () => String(randomInt(0, 10_000)).padStart(4, '0')): string {
  for (;;) {
    const p = draw();
    if (!taken.has(p)) return p;
  }
}

// ---------------------------------------------------------------- recommendation (ADR-0021 §2)

export const CARD_LIMIT_MIN_PAISE = R(30_000);
export const CARD_LIMIT_MAX_PAISE = R(1_000_000);
export const CARD_LIMIT_STEP_PAISE = R(10_000);
const RECOMMENDED_CAP = R(500_000);

export function cardRecommendation(i: { ageYears: number; score: number; monthlyIncomePaise: bigint }) {
  const reasons: string[] = [];
  if (i.ageYears < 21) reasons.push('AGE_LT_21');
  if (i.score < 680) reasons.push('SCORE_LT_680');
  if (i.monthlyIncomePaise < R(25_000)) reasons.push('INCOME_LT_25000');
  let recommendation: 'APPROVE' | 'REFER' | 'DECLINE';
  if (reasons.length) recommendation = 'DECLINE';
  else if (i.score >= 750 && i.monthlyIncomePaise >= R(50_000)) {
    recommendation = 'APPROVE';
    reasons.push('SCORE_GE_750', 'INCOME_GE_50000');
  } else {
    recommendation = 'REFER';
    if (i.score < 750) reasons.push('SCORE_680_749');
    if (i.monthlyIncomePaise < R(50_000)) reasons.push('INCOME_25000_49999');
  }
  let limit = i.monthlyIncomePaise * 3n;
  if (limit > RECOMMENDED_CAP) limit = RECOMMENDED_CAP;
  limit = (limit / CARD_LIMIT_STEP_PAISE) * CARD_LIMIT_STEP_PAISE;
  if (limit < CARD_LIMIT_MIN_PAISE) limit = CARD_LIMIT_MIN_PAISE;
  return { recommendation, reasons, recommendedLimitPaise: limit };
}
