export type BucketKey = '1-30' | '31-60' | '61-90' | '90+';

export const BUCKETS: ReadonlyArray<{ key: BucketKey; label: string }> = [
  { key: '1-30', label: '1–30 days' },
  { key: '31-60', label: '31–60 days' },
  { key: '61-90', label: '61–90 days' },
  { key: '90+', label: 'Over 90 days' },
];

export function bucketKey(dpd: number): BucketKey {
  if (dpd <= 30) return '1-30';
  if (dpd <= 60) return '31-60';
  if (dpd <= 90) return '61-90';
  return '90+';
}

const DAY = 24 * 3600_000;
const dayNum = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);

/** Days from the oldest OVERDUE instalment's due date to the business date (0 if none; never negative). */
export function daysPastDue(businessDate: string, overdueDueDates: string[]): number {
  if (!overdueDueDates.length) return 0;
  const oldest = overdueDueDates.reduce((a, b) => (a <= b ? a : b));
  return Math.max(0, dayNum(businessDate) - dayNum(oldest));
}

/** All four buckets, always present (TD §5.6). Loans with dpd < 1 are not aged. */
export function agingBuckets(loans: Array<{ dpd: number; overduePaise: number }>) {
  const out = BUCKETS.map((b) => ({ ...b, loans: 0, overduePaise: 0 }));
  for (const l of loans) {
    if (l.dpd < 1) continue;
    const b = out.find((x) => x.key === bucketKey(l.dpd))!;
    b.loans += 1;
    b.overduePaise += l.overduePaise;
  }
  return out;
}
