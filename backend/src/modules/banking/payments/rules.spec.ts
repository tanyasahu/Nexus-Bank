import { checkPaymentRules, PaymentRuleInput, LIMITS } from './rules';
import { BankingRuleError } from '../common/rule-error';

const rupees = (r: number) => BigInt(Math.round(r * 100));

const base = (over: Partial<PaymentRuleInput> = {}): PaymentRuleInput => ({
  kind: 'TRANSFER',
  mode: 'NEFT',
  amountPaise: rupees(1_000),
  availablePaise: rupees(1_00_000),
  usedTodayPaise: 0n,
  beneficiary: { kind: 'EXTERNAL', createdAt: new Date('2026-01-01'), usedSinceCreatedPaise: 0n },
  now: new Date('2026-11-17T10:00:00Z'),
  ...over,
});

const code = (input: PaymentRuleInput) => {
  try {
    checkPaymentRules(input);
    return 'OK';
  } catch (e) {
    return (e as BankingRuleError).code;
  }
};

describe('checkPaymentRules (ADR-0015)', () => {
  it('passes a normal NEFT transfer with no fee', () => {
    expect(checkPaymentRules(base())).toEqual({ feePaise: 0n, totalPaise: rupees(1_000) });
  });

  it('charges ₹5.90 on IMPS and caps IMPS at ₹5,00,000', () => {
    expect(checkPaymentRules(base({ mode: 'IMPS' })).feePaise).toBe(590n);
    expect(code(base({ mode: 'IMPS', amountPaise: rupees(5_00_000), availablePaise: rupees(6_00_000) }))).toBe('OK');
    expect(code(base({ mode: 'IMPS', amountPaise: rupees(5_00_000) + 1n, availablePaise: rupees(6_00_000) }))).toBe(
      'LIMIT_IMPS_MAX',
    );
  });

  it('requires RTGS to be at least ₹2,00,000', () => {
    expect(code(base({ mode: 'RTGS', amountPaise: rupees(1_99_999) }))).toBe('LIMIT_RTGS_MIN');
    expect(code(base({ mode: 'RTGS', amountPaise: rupees(2_00_000), availablePaise: rupees(3_00_000) }))).toBe('OK');
  });

  it('enforces the ₹10,00,000 daily limit including today’s earlier payments', () => {
    expect(
      code(base({ amountPaise: rupees(1), usedTodayPaise: rupees(10_00_000), availablePaise: rupees(20_00_000) })),
    ).toBe('LIMIT_DAILY_EXCEEDED');
    expect(
      code(base({ amountPaise: rupees(1), usedTodayPaise: rupees(9_99_999), availablePaise: rupees(20_00_000) })),
    ).toBe('OK');
  });

  it('caps a beneficiary added under 24h ago at ₹50,000 total', () => {
    const fresh = { kind: 'EXTERNAL' as const, createdAt: new Date('2026-11-17T00:00:00Z'), usedSinceCreatedPaise: rupees(40_000) };
    expect(code(base({ beneficiary: fresh, amountPaise: rupees(10_000) }))).toBe('OK');
    expect(code(base({ beneficiary: fresh, amountPaise: rupees(10_001) }))).toBe('LIMIT_NEW_BENEFICIARY');
    // After 24h the cap no longer applies.
    expect(
      code(base({ beneficiary: { ...fresh, createdAt: new Date('2026-11-16T09:59:00Z') }, amountPaise: rupees(60_000) })),
    ).toBe('OK');
  });

  it('requires available balance to cover amount + fee', () => {
    expect(code(base({ mode: 'IMPS', amountPaise: rupees(1_000), availablePaise: rupees(1_000) }))).toBe(
      'INSUFFICIENT_FUNDS',
    );
  });

  it('only allows INTERNAL mode for internal beneficiaries and vice versa', () => {
    expect(code(base({ mode: 'INTERNAL' }))).toBe('MODE_NOT_ALLOWED');
    expect(
      code(base({ mode: 'NEFT', beneficiary: { kind: 'INTERNAL', createdAt: new Date('2026-01-01'), usedSinceCreatedPaise: 0n } })),
    ).toBe('MODE_NOT_ALLOWED');
  });

  it('caps a single UPI payment at ₹1,00,000', () => {
    const upi = { kind: 'UPI' as const, mode: 'UPI' as const, beneficiary: null, availablePaise: rupees(5_00_000) };
    expect(code(base({ ...upi, amountPaise: rupees(1_00_000) }))).toBe('OK');
    expect(code(base({ ...upi, amountPaise: rupees(1_00_000) + 1n }))).toBe('LIMIT_UPI_MAX');
  });

  it('rejects zero or negative amounts', () => {
    expect(code(base({ amountPaise: 0n }))).toBe('INVALID_AMOUNT');
    expect(code(base({ amountPaise: -1n }))).toBe('INVALID_AMOUNT');
  });

  it('keeps every limit in one LIMITS table', () => {
    expect(LIMITS).toMatchObject({
      dailyLimitPaise: rupees(10_00_000),
      impsMaxPaise: rupees(5_00_000),
      impsFeePaise: 590n,
      rtgsMinPaise: rupees(2_00_000),
      newBeneficiaryCapPaise: rupees(50_000),
      upiMaxPaise: rupees(1_00_000),
    });
  });
});
