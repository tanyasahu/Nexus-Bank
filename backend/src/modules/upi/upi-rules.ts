import { CollectStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { LIMITS } from '../banking/payments/rules';
import { BankingRuleError } from '../banking/common/rule-error';
import { UPI } from './upi.config';

/**
 * Pure UPI rules (technical-design §3): PIN policy, attempts/lock, limits incl.
 * cooling, simulated outcome, QR build/parse, collect state machine. No I/O.
 */

const fmt = (paise: bigint) => `₹${(Number(paise) / 100).toLocaleString('en-IN')}`;

// ------------------------------------------------------------------ PIN

/** null when acceptable; FORMAT = not exactly 6 digits; WEAK = all-same or a straight sequence (ADR-0044 §2). */
/** "Savings" / "••4821" labels for UPI account pickers (TD §5). */
export const accountTypeLabel = (type: string) => `${type.charAt(0)}${type.slice(1).toLowerCase()}`;
export const maskShort = (accountNumber: string) => `••${accountNumber.slice(-4)}`;

export function pinProblem(pin: string): 'FORMAT' | 'WEAK' | null {
  if (typeof pin !== 'string' || !new RegExp(`^\\d{${UPI.pinLength}}$`).test(pin)) return 'FORMAT';
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (steps.every((s) => s === 0) || steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'WEAK';
  return null;
}

export const newSalt = () => crypto.randomBytes(16).toString('hex');

/** sha256(salt:pin) — the project's Phase 1 approach (ADR-0044 §2; stronger hashing is on the pre-production checklist). */
export const hashPin = (pin: string, salt: string) => crypto.createHash('sha256').update(`${salt}:${pin}`).digest('hex');

export const pinMatches = (pin: string, salt: string, pinHash: string) => {
  const a = Buffer.from(hashPin(pin, salt), 'hex');
  const b = Buffer.from(pinHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export interface PinCounters {
  failedAttempts: number;
  lockedUntil: Date | null;
}

export const isLocked = (lockedUntil: Date | null, now: Date) => lockedUntil !== null && lockedUntil.getTime() > now.getTime();

export function pinState(pin: PinCounters | null, now: Date): 'NOT_SET' | 'ACTIVE' | 'LOCKED' {
  if (!pin) return 'NOT_SET';
  return isLocked(pin.lockedUntil, now) ? 'LOCKED' : 'ACTIVE';
}

export interface PinAttemptResult extends PinCounters {
  outcome: 'OK' | 'INVALID' | 'LOCKED';
  attemptsLeft: number;
  /** True only on the wrong attempt that caused the lock (audit UPI_PIN_LOCKED). */
  justLocked: boolean;
}

/**
 * TD §4 "PIN": wrong → attempts++; at 3 → locked 24 h and attempts reset;
 * correct → attempts reset. While locked every attempt is refused unchanged.
 */
export function applyPinAttempt(state: PinCounters, correct: boolean, now: Date): PinAttemptResult {
  if (isLocked(state.lockedUntil, now)) {
    return { outcome: 'LOCKED', failedAttempts: state.failedAttempts, lockedUntil: state.lockedUntil, attemptsLeft: 0, justLocked: false };
  }
  if (correct) return { outcome: 'OK', failedAttempts: 0, lockedUntil: null, attemptsLeft: UPI.maxPinAttempts, justLocked: false };
  const failed = state.failedAttempts + 1;
  if (failed >= UPI.maxPinAttempts) {
    return { outcome: 'LOCKED', failedAttempts: 0, lockedUntil: new Date(now.getTime() + UPI.pinLockMs), attemptsLeft: 0, justLocked: true };
  }
  return { outcome: 'INVALID', failedAttempts: failed, lockedUntil: null, attemptsLeft: UPI.maxPinAttempts - failed, justLocked: false };
}

/** End of the ₹5,000 cooling window after a PIN set/reset, or null once it has passed. */
export function coolingUntil(setAt: Date, now: Date): Date | null {
  const until = new Date(setAt.getTime() + UPI.coolingWindowMs);
  return until.getTime() > now.getTime() ? until : null;
}

// --------------------------------------------------------------- limits

export interface UpiLimitInput {
  amountPaise: bigint;
  availablePaise: bigint;
  /** UPI sent today (IST), SUCCESS/PROCESSING, excluding this payment. */
  upiUsedTodayPaise: bigint;
  /** Everything counting toward the overall daily limit today (ADR-0015), excluding this payment. */
  allUsedTodayPaise: bigint;
  /** UPI sent from this account since its PIN was set, or null when the account is not cooling. */
  coolingUsedPaise: bigint | null;
}

/** Throws the first broken rule (TD §5 codes). */
export function checkUpiLimits(i: UpiLimitInput): void {
  if (i.amountPaise <= 0n) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');
  if (i.amountPaise > UPI.perPaymentPaise) {
    throw new BankingRuleError('UPI_LIMIT_PER_PAYMENT', `UPI allows up to ${fmt(UPI.perPaymentPaise)} per payment.`);
  }
  if (i.coolingUsedPaise !== null && i.coolingUsedPaise + i.amountPaise > UPI.coolingCapPaise) {
    const left = UPI.coolingCapPaise - i.coolingUsedPaise;
    throw new BankingRuleError(
      'UPI_COOLING_LIMIT',
      `For 24 hours after setting a UPI PIN you can send up to ${fmt(UPI.coolingCapPaise)}. ${fmt(left > 0n ? left : 0n)} left.`,
    );
  }
  if (i.upiUsedTodayPaise + i.amountPaise > UPI.dailyPaise) {
    const left = UPI.dailyPaise - i.upiUsedTodayPaise;
    throw new BankingRuleError('UPI_LIMIT_DAILY', `UPI limit is ${fmt(UPI.dailyPaise)} per day. You can send ${fmt(left > 0n ? left : 0n)} more today.`);
  }
  if (i.allUsedTodayPaise + i.amountPaise > LIMITS.dailyLimitPaise) {
    const left = LIMITS.dailyLimitPaise - i.allUsedTodayPaise;
    throw new BankingRuleError('DAILY_LIMIT', `This is over your daily limit. You can send up to ${fmt(left > 0n ? left : 0n)} more today.`);
  }
  if (i.amountPaise > i.availablePaise) {
    throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.');
  }
}

// ----------------------------------------------------------- simulation

export type SimOutcome = 'PENDING_SUCCESS' | 'PENDING_REVERSE' | 'REMOTE_DECLINE';

/** ADR-0044 §5: .11 → pending then success, .12 → pending then reversed, .13 → declined. */
export function simOutcome(amountPaise: bigint, enabled: boolean): SimOutcome | null {
  if (!enabled) return null;
  switch (amountPaise % 100n) {
    case 11n:
      return 'PENDING_SUCCESS';
    case 12n:
      return 'PENDING_REVERSE';
    case 13n:
      return 'REMOTE_DECLINE';
    default:
      return null;
  }
}

// ------------------------------------------------------- handles and QR

const HANDLE_RE = /^[a-z0-9._-]{2,}@[a-z]{2,}$/;

export const isUpiHandle = (h: string) => HANDLE_RE.test(h);
export const isNexusHandle = (h: string) => h.endsWith(`@${UPI.domain}`);
export const mobileHandle = (mobile: string) => `${mobile}@${UPI.domain}`;

export type UpiQuery = { kind: 'MOBILE'; mobile: string; handle: string } | { kind: 'HANDLE'; handle: string };

/** `q` of GET /upi/resolve: a 10-digit mobile number or a UPI handle. */
export function parseUpiQuery(q: string): UpiQuery | null {
  const s = (q ?? '').trim().toLowerCase();
  if (/^\d{10}$/.test(s)) return { kind: 'MOBILE', mobile: s, handle: mobileHandle(s) };
  return isUpiHandle(s) ? { kind: 'HANDLE', handle: s } : null;
}

const qrInvalid = () => new BankingRuleError('UPI_QR_INVALID', 'This isn’t a valid UPI QR code.');

/** `upi://pay?pa=<handle>&pn=<name>&am=<rupees.paise>&cu=INR&tn=<note>` (TD §5). */
export function buildUpiQr(i: { handle: string; name: string; amountPaise?: number | null; note?: string | null }): string {
  const parts = [`pa=${encodeURIComponent(i.handle)}`, `pn=${encodeURIComponent(i.name)}`];
  if (i.amountPaise) parts.push(`am=${Math.floor(i.amountPaise / 100)}.${String(i.amountPaise % 100).padStart(2, '0')}`);
  parts.push('cu=INR');
  if (i.note) parts.push(`tn=${encodeURIComponent(i.note)}`);
  return `upi://pay?${parts.join('&')}`;
}

export function parseUpiQr(text: string): { handle: string; name: string; amountPaise: number | null; note: string | null } {
  const m = /^upi:\/\/pay\?(.*)$/i.exec((text ?? '').trim());
  if (!m) throw qrInvalid();
  const params = new URLSearchParams(m[1]);
  const handle = (params.get('pa') ?? '').trim().toLowerCase();
  if (!isUpiHandle(handle)) throw qrInvalid();
  const cu = params.get('cu');
  if (cu !== null && cu.toUpperCase() !== 'INR') throw qrInvalid();
  let amountPaise: number | null = null;
  const am = params.get('am');
  if (am !== null && am !== '') {
    if (!/^\d+(\.\d{1,2})?$/.test(am)) throw qrInvalid();
    const [r, p = ''] = am.split('.');
    amountPaise = Number(r) * 100 + Number(p.padEnd(2, '0'));
    if (amountPaise <= 0) throw qrInvalid();
  }
  return { handle, name: params.get('pn') ?? '', amountPaise, note: params.get('tn') || null };
}

// -------------------------------------------------------------- collect

export type CollectAction = 'APPROVE' | 'DECLINE' | 'CANCEL' | 'EXPIRE';

const COLLECT_TARGET: Record<CollectAction, CollectStatus> = {
  APPROVE: 'APPROVED',
  DECLINE: 'DECLINED',
  CANCEL: 'CANCELLED',
  EXPIRE: 'EXPIRED',
};

/** TD §4 "Collect": only PENDING moves; every other status is final. */
export function collectNext(from: CollectStatus, action: CollectAction): CollectStatus {
  if (from !== 'PENDING') throw new BankingRuleError('COLLECT_NOT_PENDING', 'This request is no longer pending.', { status: from });
  return COLLECT_TARGET[action];
}

// --------------------------------------------------------------- misc

export const isExpired = (at: Date, now: Date) => at.getTime() <= now.getTime();

/** Whole seconds left until `at` on the sandbox clock (never the client clock); integer, >= 0. */
export const expiresInSeconds = (at: Date, now: Date) => Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 1000));

/** 12-digit numeric UPI reference (ADR-0044 §7). Uniqueness is enforced by the DB. */
export const newUpiRef = () => String(crypto.randomInt(1, 10)) + Array.from({ length: 11 }, () => crypto.randomInt(0, 10)).join('');
