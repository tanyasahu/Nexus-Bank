import { lastMonths, lastNDates, methodGroup, METHOD_GROUPS, monthWindow, successRatePct } from './dashboard-calc';

describe('dashboard calculations (ADR-0033, TD §5.1)', () => {
  it('groups payment modes', () => {
    expect(methodGroup('UPI')).toBe('UPI');
    expect(methodGroup('IMPS')).toBe('IMPS');
    expect(methodGroup('NEFT')).toBe('NEFT');
    expect(methodGroup('RTGS')).toBe('RTGS');
    expect(methodGroup('INTERNAL')).toBe('OTHER');
    expect(methodGroup('BILLPAY')).toBe('OTHER');
    expect(METHOD_GROUPS).toEqual(['UPI', 'IMPS', 'NEFT', 'RTGS', 'OTHER']);
  });
  it('success rate is null on a zero denominator and rounded to 2 dp', () => {
    expect(successRatePct(0, 0)).toBeNull();
    expect(successRatePct(2, 1)).toBe(66.67);
    expect(successRatePct(5, 0)).toBe(100);
    expect(successRatePct(0, 3)).toBe(0);
  });
  it('last 7 business dates end today, oldest first', () => {
    expect(lastNDates('2026-03-02', 7)).toEqual([
      '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02',
    ]);
  });
  it('month window is IST-midnight to IST-midnight', () => {
    const w = monthWindow('2026-11');
    expect(w.gte.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(w.lt.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });
  it('last 6 months end with the current one, flagged partial, across a year edge', () => {
    expect(lastMonths('2026-02-10', 6)).toEqual([
      { month: '2025-09', partial: false },
      { month: '2025-10', partial: false },
      { month: '2025-11', partial: false },
      { month: '2025-12', partial: false },
      { month: '2026-01', partial: false },
      { month: '2026-02', partial: true },
    ]);
  });
});
