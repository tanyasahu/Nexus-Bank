import {
  accrueMilliPaise,
  billAmountPaise,
  isValidIfsc,
  isValidUpiId,
  nextRunDate,
  quarterEndOnOrAfter,
  tierFor,
} from './banking-rules';

const rupees = (r: number) => BigInt(Math.round(r * 100));

describe('interest accrual (ADR-0016 §1)', () => {
  it('accrues balance × rate / 365 per day, in milli-paise', () => {
    // ₹1,00,000 at 3.50% for 1 day = ₹9.589... = 958.9 paise = 958904 milli-paise (floored)
    expect(accrueMilliPaise(rupees(1_00_000), 350, 1)).toBe(958_904n);
    expect(accrueMilliPaise(rupees(1_00_000), 350, 365)).toBe(350_000_000n); // ₹3,500 exactly
  });

  it('never accrues on zero/negative balances or zero rate', () => {
    expect(accrueMilliPaise(0n, 350, 30)).toBe(0n);
    expect(accrueMilliPaise(-rupees(1_000), 350, 30)).toBe(0n);
    expect(accrueMilliPaise(rupees(1_000), 0, 30)).toBe(0n);
  });

  it('finds the next quarter end (31 Mar / 30 Jun / 30 Sep / 31 Dec)', () => {
    expect(quarterEndOnOrAfter(new Date('2026-11-17T00:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(quarterEndOnOrAfter(new Date('2026-12-31T00:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(quarterEndOnOrAfter(new Date('2027-01-01T00:00:00Z')).toISOString().slice(0, 10)).toBe('2027-03-31');
    expect(quarterEndOnOrAfter(new Date('2027-04-15T00:00:00Z')).toISOString().slice(0, 10)).toBe('2027-06-30');
  });
});

describe('schedule next run', () => {
  it('moves monthly/quarterly runs forward, clamping to month end', () => {
    expect(nextRunDate(new Date('2026-12-01T03:30:00Z'), 'MONTHLY', 1).toISOString()).toBe('2027-01-01T03:30:00.000Z');
    expect(nextRunDate(new Date('2027-01-31T03:30:00Z'), 'MONTHLY', 31).toISOString()).toBe('2027-02-28T03:30:00.000Z');
    expect(nextRunDate(new Date('2027-02-28T03:30:00Z'), 'MONTHLY', 31).toISOString()).toBe('2027-03-31T03:30:00.000Z');
    expect(nextRunDate(new Date('2026-11-28T03:30:00Z'), 'QUARTERLY', 28).toISOString()).toBe('2027-02-28T03:30:00.000Z');
  });
});

describe('validation', () => {
  it('validates IFSC: 11 chars, 4 letters, 5th char 0, 6 alphanumerics', () => {
    expect(isValidIfsc('HDFC0001234')).toBe(true);
    expect(isValidIfsc('hdfc0001234')).toBe(true);
    expect(isValidIfsc('HDFC1001234')).toBe(false);
    expect(isValidIfsc('HDFC000123')).toBe(false);
    expect(isValidIfsc('1DFC0001234')).toBe(false);
  });

  it('validates UPI IDs as handle@provider', () => {
    expect(isValidUpiId('priya.sharma@nxbk')).toBe(true);
    expect(isValidUpiId('bigbasket@icici')).toBe(true);
    expect(isValidUpiId('no-at-sign')).toBe(false);
    expect(isValidUpiId('@nxbk')).toBe(false);
    expect(isValidUpiId('a@b@c')).toBe(false);
  });
});

describe('tiers (ADR-0016 §2)', () => {
  it('is Classic below ₹10L, Privilege from ₹10L, Wealth from ₹50L', () => {
    expect(tierFor(rupees(9_99_999))).toBe('CLASSIC');
    expect(tierFor(rupees(10_00_000))).toBe('PRIVILEGE');
    expect(tierFor(rupees(50_00_000))).toBe('WEALTH');
  });
});

describe('sandbox bill amounts', () => {
  it('are deterministic per biller + consumer number and within ₹200–₹5,000', () => {
    const a = billAmountPaise('bescom', '1234567890');
    expect(billAmountPaise('bescom', '1234567890')).toBe(a);
    expect(a).toBeGreaterThanOrEqual(rupees(200));
    expect(a).toBeLessThanOrEqual(rupees(5_000));
    expect(billAmountPaise('bescom', '1234567891')).not.toBe(a);
  });
});
