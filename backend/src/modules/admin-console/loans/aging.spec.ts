import { agingBuckets, bucketKey, daysPastDue } from './aging';

describe('loan aging (TD §5.6, §9.1 item 8)', () => {
  it.each([
    [1, '1-30'],
    [30, '1-30'],
    [31, '31-60'],
    [60, '31-60'],
    [61, '61-90'],
    [90, '61-90'],
    [91, '90+'],
  ])('%i days past due is bucket %s', (d, key) => expect(bucketKey(d as number)).toBe(key));

  it('daysPastDue comes from the OLDEST overdue instalment, 0 when none', () => {
    const today = '2026-11-18';
    expect(daysPastDue(today, [])).toBe(0);
    expect(daysPastDue(today, ['2026-11-10', '2026-10-19'])).toBe(30);
    expect(daysPastDue(today, ['2026-11-18'])).toBe(0);
  });

  it('always returns the four buckets, labelled, with zeros', () => {
    const b = agingBuckets([]);
    expect(b.map((x) => x.key)).toEqual(['1-30', '31-60', '61-90', '90+']);
    expect(b.map((x) => x.label)).toEqual(['1–30 days', '31–60 days', '61–90 days', 'Over 90 days']);
    expect(b.every((x) => x.loans === 0 && x.overduePaise === 0)).toBe(true);
  });

  it('counts loans and sums overdue paise per bucket', () => {
    const b = agingBuckets([
      { dpd: 5, overduePaise: 100 },
      { dpd: 30, overduePaise: 50 },
      { dpd: 31, overduePaise: 7 },
      { dpd: 200, overduePaise: 9 },
    ]);
    expect(b[0]).toMatchObject({ loans: 2, overduePaise: 150 });
    expect(b[1]).toMatchObject({ loans: 1, overduePaise: 7 });
    expect(b[2]).toMatchObject({ loans: 0 });
    expect(b[3]).toMatchObject({ loans: 1, overduePaise: 9 });
  });
});
