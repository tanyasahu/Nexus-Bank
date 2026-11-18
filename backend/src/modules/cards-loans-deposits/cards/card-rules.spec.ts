/**
 * Pure card rules (cards-loans-deposits TD §5.2, §6 job 6, §7, §13 "Cards";
 * ADR-0019, ADR-0020, ADR-0021 §2). Written before the implementation (ADR-0008).
 */
import {
  addMonthsDate,
  cardRecommendation,
  CardRuleState,
  dailyLimitCheck,
  defaultLimits,
  istDayStart,
  maxLimits,
  minimumDue,
  pickPanLast4,
  pinError,
  purchaseCheck,
  statementMonthsDue,
  statementPeriod,
  statementStatus,
  toPayPaise,
  validateLimits,
} from './card-rules';

const L = (r: number) => BigInt(r) * 100n; // rupees → paise

describe('pinError (ADR-0019 §5)', () => {
  it.each(['1357', '2580', '0429', '9021'])('accepts %s', (p) => expect(pinError(p, p)).toBeNull());
  it.each(['123', '12345', 'abcd', '12a4', '', ' 1357'])('rejects malformed %p as PIN_INVALID', (p) => expect(pinError(p, p)).toBe('PIN_INVALID'));
  it.each(['0000', '1111', '9999'])('rejects all-same %s', (p) => expect(pinError(p, p)).toBe('PIN_INVALID'));
  it.each(['0123', '1234', '6789', '3456', '9876', '3210', '4321'])('rejects straight run %s', (p) => expect(pinError(p, p)).toBe('PIN_INVALID'));
  it('accepts runs that wrap or skip (7890, 8901, 1235)', () => {
    for (const p of ['7890', '8901', '1235']) expect(pinError(p, p)).toBeNull();
  });
  it('PIN_MISMATCH when valid but different; PIN_INVALID wins over mismatch', () => {
    expect(pinError('1357', '1358')).toBe('PIN_MISMATCH');
    expect(pinError('1111', '1358')).toBe('PIN_INVALID');
  });
});

describe('limits (ADR-0019 §3, ADR-0020 §7)', () => {
  it('debit defaults and maximums', () => {
    expect(defaultLimits('DEBIT', null)).toEqual({ atm: L(50_000), pos: L(100_000), online: L(100_000), contactless: L(10_000) });
    expect(maxLimits('DEBIT', null)).toEqual({ atm: L(100_000), pos: L(500_000), online: L(500_000), contactless: L(50_000) });
  });
  it('credit: ATM fixed at 0; max = credit limit; defaults capped by the credit limit', () => {
    expect(maxLimits('CREDIT', L(80_000))).toEqual({ atm: 0n, pos: L(80_000), online: L(80_000), contactless: L(80_000) });
    expect(defaultLimits('CREDIT', L(500_000))).toEqual({ atm: 0n, pos: L(100_000), online: L(100_000), contactless: L(10_000) });
    expect(defaultLimits('CREDIT', L(30_000))).toEqual({ atm: 0n, pos: L(30_000), online: L(30_000), contactless: L(10_000) });
  });

  const debitMax = maxLimits('DEBIT', null);
  it('accepts 0 and the max, in ₹1,000 steps', () => {
    expect(validateLimits('DEBIT', { atm: 0n, pos: L(500_000), online: L(1_000), contactless: L(50_000) }, debitMax)).toBeNull();
  });
  it('LIMIT_OUT_OF_RANGE above the max or below 0', () => {
    expect(validateLimits('DEBIT', { atm: L(101_000) }, debitMax)).toBe('LIMIT_OUT_OF_RANGE');
    expect(validateLimits('DEBIT', { pos: -L(1_000) }, debitMax)).toBe('LIMIT_OUT_OF_RANGE');
  });
  it('LIMIT_STEP when not a multiple of ₹1,000', () => {
    expect(validateLimits('DEBIT', { online: L(1_500) }, debitMax)).toBe('LIMIT_STEP');
    expect(validateLimits('DEBIT', { contactless: 1n }, debitMax)).toBe('LIMIT_STEP');
  });
  it('credit: ATM ≠ 0 → ATM_NOT_SUPPORTED (wins over range); ATM 0 is fine; max is the credit limit', () => {
    const creditMax = maxLimits('CREDIT', L(80_000));
    expect(validateLimits('CREDIT', { atm: L(1_000) }, creditMax)).toBe('ATM_NOT_SUPPORTED');
    expect(validateLimits('CREDIT', { atm: L(999_000) }, creditMax)).toBe('ATM_NOT_SUPPORTED');
    expect(validateLimits('CREDIT', { atm: 0n, pos: L(80_000) }, creditMax)).toBeNull();
    expect(validateLimits('CREDIT', { online: L(81_000) }, creditMax)).toBe('LIMIT_OUT_OF_RANGE');
    expect(validateLimits('CREDIT', { contactless: L(10_500) }, creditMax)).toBe('LIMIT_STEP');
  });
});

describe('purchaseCheck — the ONE check order (TD §5.2, ADR-0020 §3)', () => {
  const debit: CardRuleState = {
    kind: 'DEBIT',
    status: 'ACTIVE',
    onlineEnabled: true,
    internationalEnabled: false,
    contactlessEnabled: true,
    limits: { atm: L(50_000), pos: L(100_000), online: L(100_000), contactless: L(10_000) },
  };
  const credit: CardRuleState = { ...debit, kind: 'CREDIT', limits: { ...debit.limits, atm: 0n } };
  const req = (channel: 'ATM' | 'POS' | 'ONLINE' | 'CONTACTLESS', amountPaise = L(1_000), international = false) => ({ channel, amountPaise, international });

  it('approves when nothing fails', () => {
    for (const ch of ['ATM', 'POS', 'ONLINE', 'CONTACTLESS'] as const) expect(purchaseCheck(debit, req(ch))).toBeNull();
  });
  it('1 CARD_BLOCKED wins over everything (incl. locked state checks)', () => {
    expect(purchaseCheck({ ...credit, status: 'BLOCKED', onlineEnabled: false }, req('ATM', L(9_000), true))).toBe('CARD_BLOCKED');
  });
  it('2 CARD_LOCKED wins over ATM_NOT_SUPPORTED', () => {
    expect(purchaseCheck({ ...credit, status: 'LOCKED' }, req('ATM'))).toBe('CARD_LOCKED');
  });
  it('3 ATM_NOT_SUPPORTED (credit) wins over INTERNATIONAL_DISABLED', () => {
    expect(purchaseCheck(credit, req('ATM', L(1_000), true))).toBe('ATM_NOT_SUPPORTED');
  });
  it('4 CHANNEL_DISABLED (toggle off, or limit 0) wins over INTERNATIONAL_DISABLED', () => {
    expect(purchaseCheck({ ...debit, onlineEnabled: false }, req('ONLINE', L(1_000), true))).toBe('CHANNEL_DISABLED');
    expect(purchaseCheck({ ...debit, contactlessEnabled: false }, req('CONTACTLESS', L(1_000), true))).toBe('CHANNEL_DISABLED');
    expect(purchaseCheck({ ...debit, limits: { ...debit.limits, pos: 0n } }, req('POS', L(1_000), true))).toBe('CHANNEL_DISABLED');
    expect(purchaseCheck({ ...debit, limits: { ...debit.limits, atm: 0n } }, req('ATM', L(1_000), true))).toBe('CHANNEL_DISABLED');
  });
  it('5 INTERNATIONAL_DISABLED wins over CONTACTLESS_TXN_CAP; allowed when enabled', () => {
    expect(purchaseCheck(debit, req('CONTACTLESS', L(6_000), true))).toBe('INTERNATIONAL_DISABLED');
    expect(purchaseCheck({ ...debit, internationalEnabled: true }, req('ONLINE', L(1_000), true))).toBeNull();
  });
  it('6 CONTACTLESS_TXN_CAP above ₹5,000 (₹5,000 itself is fine)', () => {
    expect(purchaseCheck(debit, req('CONTACTLESS', L(5_000)))).toBeNull();
    expect(purchaseCheck(debit, req('CONTACTLESS', L(5_000) + 1n))).toBe('CONTACTLESS_TXN_CAP');
  });
  it('7 DAILY_LIMIT_EXCEEDED: used + amount above the channel limit', () => {
    expect(dailyLimitCheck(L(10_000), L(6_000), L(4_000))).toBeNull();
    expect(dailyLimitCheck(L(10_000), L(6_000), L(4_000) + 1n)).toBe('DAILY_LIMIT_EXCEEDED');
  });
});

describe('minimumDue (ADR-0020 §4)', () => {
  it('5% rounded up to the rupee when above ₹200', () => {
    expect(minimumDue(L(38_420))).toBe(L(1_921));
    expect(minimumDue(L(10_001) + 50n)).toBe(L(501)); // 5% = 500.0525 → ₹501
  });
  it('₹200 floor', () => expect(minimumDue(L(2_500))).toBe(L(200)));
  it('never more than the balance', () => expect(minimumDue(L(150))).toBe(L(150)));
});

describe('statement periods (TD §6 job 6, IST half-open)', () => {
  it('statementPeriod for a month', () => {
    expect(statementPeriod('2026-11')).toEqual({
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      statementDate: '2026-12-01',
      dueDate: '2026-12-20',
    });
    expect(statementPeriod('2026-12').statementDate).toBe('2027-01-01');
    expect(statementPeriod('2028-02').periodEnd).toBe('2028-02-29');
  });
  it('istDayStart is 00:00 IST (18:30 UTC the day before)', () => {
    expect(istDayStart('2026-12-01').toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });
  it('months due: from the opening month, statementDate ≤ today, after the last stated month', () => {
    expect(statementMonthsDue('2026-10', null, '2026-11-30')).toEqual(['2026-10']);
    expect(statementMonthsDue('2026-10', null, '2026-12-01')).toEqual(['2026-10', '2026-11']);
    expect(statementMonthsDue('2026-11', null, '2026-11-30')).toEqual([]);
    expect(statementMonthsDue('2026-10', '2026-10', '2027-01-15')).toEqual(['2026-11', '2026-12']);
  });
  it('addMonthsDate clamps nothing (statement dates are 1st/20th)', () => {
    expect(addMonthsDate('2026-12-01', 1)).toBe('2027-01-01');
  });
});

describe('"to pay", status and overdue (TD §7, ADR-0020 §5)', () => {
  it('toPay = max(0, statement balance − paid since)', () => {
    expect(toPayPaise(L(38_420), L(10_000))).toBe(L(28_420));
    expect(toPayPaise(L(38_420), L(40_000))).toBe(0n);
  });
  const s = { statementBalancePaise: L(10_000), minimumDuePaise: L(500), dueDate: '2026-12-20' };
  it('PAID when paid ≥ balance', () => expect(statementStatus(s, L(10_000), '2026-12-25')).toBe('PAID'));
  it('OVERDUE when due date passed and paid < minimum due', () => {
    expect(statementStatus(s, L(499), '2026-12-21')).toBe('OVERDUE');
    expect(statementStatus(s, L(499), '2026-12-20')).toBe('PARTIAL'); // due date itself is not past
  });
  it('PARTIAL / UNPAID otherwise', () => {
    expect(statementStatus(s, L(500), '2026-12-25')).toBe('PARTIAL');
    expect(statementStatus(s, 0n, '2026-12-10')).toBe('UNPAID');
  });
});

describe('pickPanLast4 (ADR-0019 §2)', () => {
  it('re-draws while the digits collide with another non-blocked card of the customer', () => {
    const draws = ['4417', '4417', '8820'];
    expect(pickPanLast4(new Set(['4417']), () => draws.shift()!)).toBe('8820');
  });
  it('is always 4 digits', () => expect(pickPanLast4(new Set())).toMatch(/^\d{4}$/));
});

describe('cardRecommendation (ADR-0021 §2)', () => {
  const ok = { ageYears: 30, score: 760, monthlyIncomePaise: L(50_000) };
  it('APPROVE at score 750 and income ₹50,000', () => {
    expect(cardRecommendation({ ...ok, score: 750 }).recommendation).toBe('APPROVE');
  });
  it('REFER just below the approve thresholds', () => {
    expect(cardRecommendation({ ...ok, score: 749 }).recommendation).toBe('REFER');
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(50_000) - 1n }).recommendation).toBe('REFER');
    expect(cardRecommendation({ ...ok, score: 680, monthlyIncomePaise: L(25_000) }).recommendation).toBe('REFER');
  });
  it('DECLINE: age < 21, score < 680, income < ₹25,000', () => {
    expect(cardRecommendation({ ...ok, ageYears: 20 })).toMatchObject({ recommendation: 'DECLINE', reasons: expect.arrayContaining(['AGE_LT_21']) });
    expect(cardRecommendation({ ...ok, ageYears: 21 }).recommendation).toBe('APPROVE');
    expect(cardRecommendation({ ...ok, score: 679 })).toMatchObject({ recommendation: 'DECLINE', reasons: expect.arrayContaining(['SCORE_LT_680']) });
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(25_000) - 1n })).toMatchObject({
      recommendation: 'DECLINE',
      reasons: expect.arrayContaining(['INCOME_LT_25000']),
    });
  });
  it('limit = 3 × income, floored to ₹10,000, capped ₹5,00,000, floor ₹30,000', () => {
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(56_789) }).recommendedLimitPaise).toBe(L(170_000));
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(400_000) }).recommendedLimitPaise).toBe(L(500_000));
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(5_000) }).recommendedLimitPaise).toBe(L(30_000));
    expect(cardRecommendation({ ...ok, monthlyIncomePaise: L(13_000) }).recommendedLimitPaise).toBe(L(30_000)); // 39,000 → 30,000
  });
});
