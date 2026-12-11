import { BankingRuleError } from '../banking/common/rule-error';
import {
  applyPinAttempt,
  buildUpiQr,
  checkUpiLimits,
  collectNext,
  coolingUntil,
  hashPin,
  expiresInSeconds,
  isExpired,
  newUpiRef,
  parseUpiQr,
  parseUpiQuery,
  pinProblem,
  pinState,
  simOutcome,
  UpiLimitInput,
} from './upi-rules';
import { UPI } from './upi.config';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof BankingRuleError) return e.code;
    throw e;
  }
  return null;
};
const NOW = new Date('2026-12-02T10:00:00Z');
const HOUR = 3_600_000;

describe('pinProblem — 6 digits, no all-same or straight sequences (ADR-0044 §2)', () => {
  it.each(['482915', '135790', '102938', '120000'])('%s is acceptable', (pin) => expect(pinProblem(pin)).toBeNull());
  it.each(['12345', '1234567', 'abcdef', '12 456', '', '12345a'])('%p is a FORMAT problem', (pin) => expect(pinProblem(pin)).toBe('FORMAT'));
  it.each(['000000', '111111', '999999', '123456', '234567', '456789', '654321', '987654', '543210', '012345'])('%s is WEAK', (pin) =>
    expect(pinProblem(pin)).toBe('WEAK'),
  );
});

describe('hashPin — salted SHA-256', () => {
  it('is deterministic for the same salt and differs by salt and PIN', () => {
    expect(hashPin('482915', 's1')).toBe(hashPin('482915', 's1'));
    expect(hashPin('482915', 's1')).not.toBe(hashPin('482915', 's2'));
    expect(hashPin('482915', 's1')).not.toBe(hashPin('482916', 's1'));
    expect(hashPin('482915', 's1')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPin('482915', 's1')).not.toContain('482915');
  });
});

describe('PIN attempts and the 24 h lock', () => {
  const fresh = { failedAttempts: 0, lockedUntil: null };

  it('correct PIN resets attempts', () => {
    expect(applyPinAttempt({ failedAttempts: 2, lockedUntil: null }, true, NOW)).toMatchObject({ outcome: 'OK', failedAttempts: 0, lockedUntil: null });
  });

  it('wrong PINs count down 2, 1, then lock for 24 h with attempts reset', () => {
    const one = applyPinAttempt(fresh, false, NOW);
    expect(one).toMatchObject({ outcome: 'INVALID', failedAttempts: 1, attemptsLeft: 2, justLocked: false });
    const two = applyPinAttempt(one, false, NOW);
    expect(two).toMatchObject({ outcome: 'INVALID', failedAttempts: 2, attemptsLeft: 1 });
    const three = applyPinAttempt(two, false, NOW);
    expect(three).toMatchObject({ outcome: 'LOCKED', failedAttempts: 0, attemptsLeft: 0, justLocked: true });
    expect(three.lockedUntil).toEqual(new Date(NOW.getTime() + UPI.pinLockMs));
  });

  it('while locked even the correct PIN is refused, and nothing changes', () => {
    const lockedUntil = new Date(NOW.getTime() + HOUR);
    expect(applyPinAttempt({ failedAttempts: 0, lockedUntil }, true, NOW)).toMatchObject({ outcome: 'LOCKED', lockedUntil, justLocked: false });
  });

  it('an expired lock no longer applies', () => {
    const r = applyPinAttempt({ failedAttempts: 0, lockedUntil: new Date(NOW.getTime() - 1) }, true, NOW);
    expect(r).toMatchObject({ outcome: 'OK', lockedUntil: null });
  });

  it('pinState: NOT_SET, ACTIVE, LOCKED', () => {
    expect(pinState(null, NOW)).toBe('NOT_SET');
    expect(pinState(fresh, NOW)).toBe('ACTIVE');
    expect(pinState({ failedAttempts: 0, lockedUntil: new Date(NOW.getTime() + 1) }, NOW)).toBe('LOCKED');
    expect(pinState({ failedAttempts: 0, lockedUntil: new Date(NOW.getTime() - 1) }, NOW)).toBe('ACTIVE');
  });

  it('coolingUntil is setAt + 24 h while it is in the future', () => {
    expect(coolingUntil(new Date(NOW.getTime() - HOUR), NOW)).toEqual(new Date(NOW.getTime() + 23 * HOUR));
    expect(coolingUntil(new Date(NOW.getTime() - 25 * HOUR), NOW)).toBeNull();
  });
});

describe('checkUpiLimits (ADR-0044 §3)', () => {
  const ok: UpiLimitInput = {
    amountPaise: 10_000n,
    availablePaise: 10_000_000n,
    upiUsedTodayPaise: 0n,
    allUsedTodayPaise: 0n,
    coolingUsedPaise: null,
  };
  it('passes an ordinary payment', () => expect(code(() => checkUpiLimits(ok))).toBeNull());
  it('refuses zero', () => expect(code(() => checkUpiLimits({ ...ok, amountPaise: 0n }))).toBe('INVALID_AMOUNT'));
  it('₹1,00,000 per payment, inclusive', () => {
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: UPI.perPaymentPaise, availablePaise: UPI.perPaymentPaise }))).toBeNull();
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: UPI.perPaymentPaise + 1n, availablePaise: 10n ** 12n }))).toBe('UPI_LIMIT_PER_PAYMENT');
  });
  it('₹1,00,000 UPI per day', () => {
    expect(code(() => checkUpiLimits({ ...ok, upiUsedTodayPaise: UPI.dailyPaise - 10_000n }))).toBeNull();
    expect(code(() => checkUpiLimits({ ...ok, upiUsedTodayPaise: UPI.dailyPaise - 9_999n }))).toBe('UPI_LIMIT_DAILY');
  });
  it('counts toward the overall ₹10,00,000 daily limit', () => {
    expect(code(() => checkUpiLimits({ ...ok, allUsedTodayPaise: 100_000_000n - 9_999n }))).toBe('DAILY_LIMIT');
  });
  it('₹5,000 cooling cap only while cooling', () => {
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: 500_000n, coolingUsedPaise: 0n }))).toBeNull();
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: 500_001n, coolingUsedPaise: 0n }))).toBe('UPI_COOLING_LIMIT');
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: 100_000n, coolingUsedPaise: 400_001n }))).toBe('UPI_COOLING_LIMIT');
    expect(code(() => checkUpiLimits({ ...ok, amountPaise: 600_000n, coolingUsedPaise: null }))).toBeNull();
  });
  it('insufficient funds last', () => {
    expect(code(() => checkUpiLimits({ ...ok, availablePaise: 9_999n }))).toBe('INSUFFICIENT_FUNDS');
  });
});

describe('simOutcome — by the paise part, only when enabled (ADR-0044 §5)', () => {
  it.each([
    [10_011n, 'PENDING_SUCCESS'],
    [10_012n, 'PENDING_REVERSE'],
    [10_013n, 'REMOTE_DECLINE'],
    [11n, 'PENDING_SUCCESS'],
    [10_000n, null],
    [10_014n, null],
    [11_100n, null],
  ])('%s → %s', (amount, expected) => expect(simOutcome(amount as bigint, true)).toBe(expected));
  it('off → always null', () => expect(simOutcome(10_012n, false)).toBeNull());
});

describe('UPI QR build/parse', () => {
  it('round-trips handle, name, amount and note', () => {
    const qr = buildUpiQr({ handle: 'chaico@nxbk', name: 'Chai Co.', amountPaise: 12_050, note: 'Tea & snacks' });
    expect(qr.startsWith('upi://pay?')).toBe(true);
    expect(qr).toContain('cu=INR');
    expect(qr).toContain('am=120.50');
    expect(parseUpiQr(qr)).toEqual({ handle: 'chaico@nxbk', name: 'Chai Co.', amountPaise: 12_050, note: 'Tea & snacks' });
  });
  it('amount and note are optional', () => {
    const qr = buildUpiQr({ handle: 'aarav.kapoor@nxbk', name: 'Aarav Kapoor' });
    expect(qr).not.toContain('am=');
    expect(parseUpiQr(qr)).toEqual({ handle: 'aarav.kapoor@nxbk', name: 'Aarav Kapoor', amountPaise: null, note: null });
  });
  it('parses an amount with no paise and lower-cases the handle', () => {
    expect(parseUpiQr('upi://pay?pa=Shop.Test@OkAxis&pn=Shop&am=250&cu=INR')).toMatchObject({ handle: 'shop.test@okaxis', amountPaise: 25_000 });
  });
  it.each([
    'https://example.com/pay?pa=a@nxbk',
    'upi://mandate?pa=a@nxbk&pn=A',
    'upi://pay?pn=NoHandle',
    'upi://pay?pa=not-a-handle&pn=X',
    'upi://pay?pa=a@nxbk&pn=A&cu=USD',
    'upi://pay?pa=a@nxbk&pn=A&am=-5',
    'upi://pay?pa=a@nxbk&pn=A&am=1.234',
    'upi://pay?pa=a@nxbk&pn=A&am=abc',
    'upi://pay?pa=a@nxbk&pn=A&am=0',
    '',
  ])('rejects %p', (text) => expect(code(() => parseUpiQr(text))).toBe('UPI_QR_INVALID'));
});

describe('parseUpiQuery — handle or 10-digit mobile', () => {
  it('mobile', () => expect(parseUpiQuery(' 9876543210 ')).toEqual({ kind: 'MOBILE', mobile: '9876543210', handle: '9876543210@nxbk' }));
  it('handle, lower-cased', () => expect(parseUpiQuery('Aarav.Kapoor@NXBK')).toEqual({ kind: 'HANDLE', handle: 'aarav.kapoor@nxbk' }));
  it.each(['12345', 'no-at-sign', '@nxbk', 'a@', ''])('invalid %p', (q) => expect(parseUpiQuery(q)).toBeNull());
});

describe('collect request state machine', () => {
  it.each([
    ['APPROVE', 'APPROVED'],
    ['DECLINE', 'DECLINED'],
    ['CANCEL', 'CANCELLED'],
    ['EXPIRE', 'EXPIRED'],
  ] as const)('PENDING --%s--> %s', (action, to) => expect(collectNext('PENDING', action)).toBe(to));
  it.each(['APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED'] as const)('%s is final: every action → COLLECT_NOT_PENDING', (from) => {
    for (const a of ['APPROVE', 'DECLINE', 'CANCEL', 'EXPIRE'] as const) expect(code(() => collectNext(from, a))).toBe('COLLECT_NOT_PENDING');
  });
});

describe('expiries and references', () => {
  it('isExpired is inclusive of the expiry instant', () => {
    expect(isExpired(NOW, NOW)).toBe(true);
    expect(isExpired(new Date(NOW.getTime() + 1), NOW)).toBe(false);
    expect(isExpired(new Date(NOW.getTime() - 1), NOW)).toBe(true);
  });
  it('newUpiRef is 12 digits', () => {
    for (let i = 0; i < 50; i++) expect(newUpiRef()).toMatch(/^[1-9]\d{11}$/);
  });
});

describe('expiresInSeconds', () => {
  const t = new Date('2026-12-03T10:00:00Z');
  it('is whole seconds to expiry, rounded up', () => {
    expect(expiresInSeconds(new Date(t.getTime() + 300_000), t)).toBe(300);
    expect(expiresInSeconds(new Date(t.getTime() + 299_100), t)).toBe(300);
  });
  it('is never negative', () => {
    expect(expiresInSeconds(new Date(t.getTime() - 5_000), t)).toBe(0);
    expect(expiresInSeconds(t, t)).toBe(0);
  });
});
