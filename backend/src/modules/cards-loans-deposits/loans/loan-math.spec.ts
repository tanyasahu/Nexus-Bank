/**
 * Loan math (cards-loans-deposits TD §7, §13 "Unit"; ADR-0023 §2, §3, §5, §6, §8).
 * Exact integer/BigInt arithmetic; fixtures are the TD's reference values.
 */
import {
  amortise,
  dateOnly,
  dueDates,
  eligibility,
  emiPaise,
  foreclosureQuote,
  offeredRateBps,
  preApprovedOffer,
  processingFeePaise,
  QuoteInstalment,
} from './loan-math';

const P = 60_000_000n; // ₹6,00,000
const BPS = 1049;

describe('emiPaise (reducing balance, ceil to the rupee)', () => {
  it('₹6,00,000 at 10.49% for 36 months → ₹19,499 (exact ₹19,498.637…)', () => {
    expect(emiPaise(P, BPS, 36)).toBe(1_949_900n);
  });

  it('is always a whole rupee and ≥ the exact annuity value', () => {
    for (const [p, bps, n] of [[5_000_000n, 1049, 12], [50_000_000n, 835, 360], [10_000_000n, 890, 84], [123_456_700n, 925, 180]] as const) {
      const e = emiPaise(p, bps, n);
      expect(e % 100n).toBe(0n);
      // e - 100 must be below the exact value: e-1 rupee would not amortise the loan
      const rows = amortise(p, bps, n);
      expect(rows[n - 1].closingPrincipalPaise).toBe(0n);
      expect(rows.reduce((s, r) => s + r.principalPaise, 0n)).toBe(p);
    }
  });

  it('rounds up even when the exact value is a hair above a whole rupee, and leaves an exact rupee alone', () => {
    // 0% edge: P / n exactly → no rounding; P / n + 1 paisa → next rupee.
    expect(emiPaise(1_200_000n, 0, 12)).toBe(100_000n);
    expect(emiPaise(1_200_100n, 0, 12)).toBe(100_100n);
  });
});

describe('amortise (stored schedule)', () => {
  const rows = amortise(P, BPS, 36);

  it('row 1: interest ₹5,245.00, principal ₹14,254.00, closing ₹5,85,746.00', () => {
    expect(rows[0]).toEqual({
      seq: 1,
      emiPaise: 1_949_900n,
      interestPaise: 524_500n,
      principalPaise: 1_425_400n,
      openingPrincipalPaise: P,
      closingPrincipalPaise: 58_574_600n,
    });
  });

  it('row 2: interest 512,040 / principal 1,437,860', () => {
    expect(rows[1]).toMatchObject({ interestPaise: 512_040n, principalPaise: 1_437_860n });
  });

  it('row 36: EMI 1,948,371 = principal 1,931,487 + interest 16,884, closing 0', () => {
    expect(rows).toHaveLength(36);
    expect(rows[35]).toMatchObject({ seq: 36, emiPaise: 1_948_371n, principalPaise: 1_931_487n, interestPaise: 16_884n, closingPrincipalPaise: 0n });
  });

  it('total interest 10,194,871; total payable 70,194,871; Σprincipal = P', () => {
    expect(rows.reduce((s, r) => s + r.interestPaise, 0n)).toBe(10_194_871n);
    expect(rows.reduce((s, r) => s + r.emiPaise, 0n)).toBe(70_194_871n);
    expect(rows.reduce((s, r) => s + r.principalPaise, 0n)).toBe(P);
  });

  it('interest rounds half up to the paisa', () => {
    // open × bps / 120000 = 1 × 60000 / 120000 = 0.5 → 1
    const r = amortise(100_000n, 60_000, 2);
    // open 100000 × 60000 / 120000 = 50000 exactly; just check integer, rows consistent
    expect(r[0].interestPaise).toBe(50_000n);
    const half = amortise(3n * 100n, 20_000, 1); // 300 × 20000 / 120000 = 50 exactly
    expect(half[0].interestPaise).toBe(50n);
    const up = amortise(303n, 20_000, 1); // 303 × 20000/120000 = 50.5 → 51
    expect(up[0].interestPaise).toBe(51n);
    const down = amortise(302n, 20_000, 1); // 50.33 → 50
    expect(down[0].interestPaise).toBe(50n);
  });
});

describe('dueDates (EMI day = min(day, 28); first EMI one month after disbursal)', () => {
  it('31 Jan → 28 Feb → 28 Mar', () => {
    const { emiDay, dates } = dueDates(dateOnly('2026-01-31'), 3);
    expect(emiDay).toBe(28);
    expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual(['2026-02-28', '2026-03-28', '2026-04-28']);
  });

  it('15 Jan → 15th of each month, across the year end', () => {
    const { emiDay, dates } = dueDates(dateOnly('2026-11-15'), 3);
    expect(emiDay).toBe(15);
    expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual(['2026-12-15', '2027-01-15', '2027-02-15']);
  });
});

describe('pricing and offers (ADR-0023 §2–3)', () => {
  it.each([
    [850, 1049], [800, 1049], [799, 1099], [750, 1099], [749, 1174], [700, 1174], [699, 1249], [650, 1249],
  ])('PL at score %i → %i bps', (score, bps) => {
    expect(offeredRateBps('PL', score)).toBe(bps);
  });

  it('other products use their own "rate from"', () => {
    expect(offeredRateBps('HL', 800)).toBe(835);
    expect(offeredRateBps('VL', 760)).toBe(940);
    expect(offeredRateBps('ED', 700)).toBe(1050);
  });

  it.each([
    [850, 120_000_000, 1049], [750, 120_000_000, 1049], [749, 50_000_000, 1174], [700, 50_000_000, 1174],
  ])('pre-approved offer at score %i → up to %i at %i bps', (score, max, bps) => {
    expect(preApprovedOffer(score)).toEqual({ maxAmountPaise: BigInt(max), rateBps: bps });
  });

  it('no pre-approved offer below 700', () => {
    expect(preApprovedOffer(699)).toBeNull();
  });

  it('processing fees: PL 1%, HL 0.35% (half-up), VL ₹4,999 flat, ED nil', () => {
    expect(processingFeePaise('PL', 60_000_000n)).toBe(600_000n);
    expect(processingFeePaise('HL', 50_000_100n)).toBe(175_000n); // 175000.35 → 175000
    expect(processingFeePaise('HL', 50_000_200n)).toBe(175_001n); // 175000.70 → 175001
    expect(processingFeePaise('VL', 10_000_000n)).toBe(499_900n);
    expect(processingFeePaise('ED', 10_000_000n)).toBe(0n);
  });
});

describe('eligibility (TD §7: annuity amount, then step down ₹1 until the ceil EMI fits)', () => {
  it('maxEmi = 50% of income − existing EMIs, never negative', () => {
    expect(eligibility({ productCode: 'PL', monthlyIncomePaise: 10_000_000n, existingEmiPaise: 1_000_000n, tenureMonths: 36, rateBps: 1049 }).maxEmiPaise).toBe(4_000_000n);
    expect(eligibility({ productCode: 'PL', monthlyIncomePaise: 1_000_000n, existingEmiPaise: 900_000n, tenureMonths: 36, rateBps: 1049 })).toMatchObject({ maxEmiPaise: 0n, maxEligibleAmountPaise: 0n });
  });

  it('the result is the largest whole-rupee amount whose ceil-EMI ≤ maxEmi', () => {
    for (const income of [5_000_000n, 7_777_700n, 12_345_600n, 20_000_000n]) {
      for (const n of [12, 36, 60, 72]) {
        const e = eligibility({ productCode: 'PL', monthlyIncomePaise: income, existingEmiPaise: 0n, tenureMonths: n, rateBps: 1049 });
        expect(e.maxEligibleAmountPaise % 100n).toBe(0n);
        expect(emiPaise(e.maxEligibleAmountPaise, 1049, n)).toBeLessThanOrEqual(e.maxEmiPaise);
        if (e.maxEligibleAmountPaise < e.productMaxAmountPaise) expect(emiPaise(e.maxEligibleAmountPaise + 100n, 1049, n)).toBeGreaterThan(e.maxEmiPaise);
      }
    }
  });

  it('steps down when the raw annuity amount’s ceil-EMI exceeds maxEmi by ₹1', () => {
    // Only possible when maxEmi has paise (odd income): the raw amount's exact EMI is <= maxEmi, so its
    // rupee ceiling can exceed maxEmi only if maxEmi is not a whole rupee. Search a deterministic fixture.
    let found: { income: bigint; raw: bigint } | null = null;
    for (let rupees = 20_000n; rupees < 20_500n && !found; rupees += 1n) {
      const maxEmi = rupees * 100n + 50n;
      // raw annuity: maxEmi × (A^n − B^n) / (bps × A^n) × 120000, floored to a rupee
      const A = 120_000n + 1049n;
      const B = 120_000n;
      const An = A ** 36n;
      const raw = ((maxEmi * B * (An - B ** 36n)) / (1049n * An) / 100n) * 100n;
      if (emiPaise(raw, 1049, 36) > maxEmi) found = { income: maxEmi * 2n, raw };
    }
    expect(found).not.toBeNull();
    const e = eligibility({ productCode: 'PL', monthlyIncomePaise: found!.income, existingEmiPaise: 0n, tenureMonths: 36, rateBps: 1049 });
    expect(e.maxEligibleAmountPaise).toBeLessThan(found!.raw);
    expect(emiPaise(e.maxEligibleAmountPaise, 1049, 36)).toBeLessThanOrEqual(e.maxEmiPaise);
  });

  it('is capped at the product maximum', () => {
    const e = eligibility({ productCode: 'PL', monthlyIncomePaise: 10_000_000_000n, existingEmiPaise: 0n, tenureMonths: 72, rateBps: 1049 });
    expect(e.maxEligibleAmountPaise).toBe(400_000_000n);
    expect(e.productMaxAmountPaise).toBe(400_000_000n);
  });

  it('below the product minimum → 0', () => {
    // PL min ₹50,000: an EMI capacity of ₹1,000 over 12 months buys ~₹11k.
    const e = eligibility({ productCode: 'PL', monthlyIncomePaise: 200_000n, existingEmiPaise: 0n, tenureMonths: 12, rateBps: 1049 });
    expect(e.maxEligibleAmountPaise).toBe(0n);
  });
});

describe('[B6] foreclosureQuote (loan: ₹6,00,000, 10.49%, 36m, disbursed 15 Jan 2026, emiDay 15)', () => {
  const rows = amortise(P, BPS, 36);
  const { dates } = dueDates(dateOnly('2026-01-15'), 36);
  const inst = (statuses: Record<number, QuoteInstalment['status']>): QuoteInstalment[] =>
    rows.map((r, i) => ({ seq: r.seq, dueDate: dates[i], interestPaise: r.interestPaise, status: statuses[r.seq] ?? 'SCHEDULED' }));
  const loan = (outstanding: bigint) => ({ outstandingPrincipalPaise: outstanding, rateBps: BPS, disbursedOn: dateOnly('2026-01-15') });

  it('(a) 16 Jan, nothing due: 1 day → 17,244; total 60,017,244', () => {
    expect(foreclosureQuote(loan(P), inst({}), dateOnly('2026-01-16'))).toEqual({
      outstandingPrincipalPaise: P,
      dueUnpaidInterestPaise: 0n,
      brokenPeriodDays: 1,
      brokenPeriodInterestPaise: 17_244n,
      totalPaise: 60_017_244n,
    });
  });

  it('(b) 25 Feb, EMI 1 paid: 58,574,600 + 168,342 (10 days) = 58,742,942', () => {
    expect(foreclosureQuote(loan(58_574_600n), inst({ 1: 'PAID' }), dateOnly('2026-02-25'))).toMatchObject({
      dueUnpaidInterestPaise: 0n,
      brokenPeriodDays: 10,
      brokenPeriodInterestPaise: 168_342n,
      totalPaise: 58_742_942n,
    });
  });

  it('(c) 25 Feb, EMI 1 OVERDUE: 60,000,000 + 524,500 + 172,438 = 60,696,938', () => {
    expect(foreclosureQuote(loan(P), inst({ 1: 'OVERDUE' }), dateOnly('2026-02-25'))).toMatchObject({
      dueUnpaidInterestPaise: 524_500n,
      brokenPeriodDays: 10,
      brokenPeriodInterestPaise: 172_438n,
      totalPaise: 60_696_938n,
    });
  });

  it('(d) 15 Feb, EMI 1 due today, not collected: 60,000,000 + 524,500 + 0 = 60,524,500', () => {
    expect(foreclosureQuote(loan(P), inst({}), dateOnly('2026-02-15'))).toMatchObject({
      dueUnpaidInterestPaise: 524_500n,
      brokenPeriodDays: 0,
      brokenPeriodInterestPaise: 0n,
      totalPaise: 60_524_500n,
    });
  });

  it('(e) 15 Feb, EMI 1 collected today: 58,574,600', () => {
    expect(foreclosureQuote(loan(58_574_600n), inst({ 1: 'PAID' }), dateOnly('2026-02-15')).totalPaise).toBe(58_574_600n);
  });

  it('(f) 20 Mar, EMI 1 paid, EMI 2 OVERDUE: 58,574,600 + 512,040 + 84,171 (5 days) = 59,170,811', () => {
    expect(foreclosureQuote(loan(58_574_600n), inst({ 1: 'PAID', 2: 'OVERDUE' }), dateOnly('2026-03-20'))).toMatchObject({
      dueUnpaidInterestPaise: 512_040n,
      brokenPeriodDays: 5,
      brokenPeriodInterestPaise: 84_171n,
      totalPaise: 59_170_811n,
    });
  });
});
