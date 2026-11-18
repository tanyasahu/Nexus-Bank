/**
 * [B7] Deposit arithmetic (cards-loans-deposits TD §6 "Deposit accrual", §7
 * "Premature payout", §13 [B7]; ADR-0024 §2, §5, §7, §8). Written before the
 * implementation (ADR-0008).
 */
import {
  addMonthsClamped,
  balanceOn,
  dayAccrualMilliPaise,
  dayFromIstInstant,
  fdMaturityDay,
  fdSlabBps,
  fyStartDay,
  istStart,
  isQuarterEnd,
  monthsHeld,
  parseYmd,
  prematureRateBps,
  prematureSettlement,
  projectDeposit,
  rdDueDay,
  rdMaturityDay,
  rdSlabBps,
  runAccrual,
  ymd,
} from './deposit-math';

const d = parseYmd;

describe('dayAccrualMilliPaise', () => {
  it('is floor(balance × rateBps / 3650) — ₹1,00,000 at 7.00% → 1,917,808 milli-paise a day', () => {
    expect(dayAccrualMilliPaise(10_000_000n, 700)).toBe(1_917_808n);
  });

  it('floors per day (never carries the fraction across days)', () => {
    // 1 paisa at 7%: 700/3650 → 0 every day; a span-then-floor would give 1 after 10 days.
    let acc = 0n;
    for (let i = 0; i < 10; i++) acc += dayAccrualMilliPaise(1n, 700);
    expect(acc).toBe(0n);
  });

  it('uses a 365-day year even in a leap year (366 days accrue 366 × the same day amount)', () => {
    const run = runAccrual({
      events: [{ day: d('2028-01-15'), amountPaise: 10_000_000n }],
      fromDay: d('2028-01-15'),
      toDay: d('2029-01-14'),
      rateBps: 700,
      accruedMilliPaise: 0n,
      capitalise: false,
    });
    const posted = run.posts.reduce((s, p) => s + p.amountPaise * 1000n, 0n);
    expect(posted + run.accruedMilliPaise).toBe(1_917_808n * 366n);
  });
});

describe('balance(d) and capitalisation valueDate', () => {
  it('counts events dated on or before d (valueDate < istStart(d+1))', () => {
    const events = [
      { day: d('2026-03-01'), amountPaise: 100n },
      { day: d('2026-04-01'), amountPaise: 5n }, // capitalisation for q = 31 Mar, valueDate istStart(1 Apr)
    ];
    expect(balanceOn(events, d('2026-02-28'))).toBe(0n);
    expect(balanceOn(events, d('2026-03-31'))).toBe(100n);
    expect(balanceOn(events, d('2026-04-01'))).toBe(105n);
  });

  it('IST day boundaries: 23:59 IST is that day; 00:00 IST is the next', () => {
    expect(ymd(dayFromIstInstant(new Date('2026-03-31T18:29:59.999Z')))).toBe('2026-03-31');
    expect(ymd(dayFromIstInstant(new Date('2026-03-31T18:30:00.000Z')))).toBe('2026-04-01');
    expect(istStart(d('2026-04-01')).toISOString()).toBe('2026-03-31T18:30:00.000Z');
  });

  it('a cumulative run posts the quarter-end interest as an event on q + 1', () => {
    const run = runAccrual({
      events: [{ day: d('2026-01-15'), amountPaise: 10_000_000n }],
      fromDay: d('2026-01-15'),
      toDay: d('2026-04-01'),
      rateBps: 700,
      accruedMilliPaise: 0n,
      capitalise: true,
    });
    expect(run.posts).toEqual([{ quarterEnd: d('2026-03-31'), amountPaise: 145_753n, accruedAfter: 408n }]);
    // 1 Apr accrues on 10,145,753 (capitalised interest included from q + 1).
    expect(run.accruedMilliPaise).toBe(408n + dayAccrualMilliPaise(10_145_753n, 700));
  });

  it('quarter ends are 31 Mar / 30 Jun / 30 Sep / 31 Dec', () => {
    for (const q of ['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31']) expect(isQuarterEnd(d(q))).toBe(true);
    for (const n of ['2026-03-30', '2026-04-01', '2026-06-29', '2026-07-01', '2026-12-30']) expect(isQuarterEnd(d(n))).toBe(false);
  });
});

describe('projectDeposit — [B7] fixture ₹1,00,000 at 7.00%, 15 Jan 2026 → 15 Jan 2027', () => {
  const base = { amountPaise: 10_000_000n, openedOn: d('2026-01-15'), maturityDay: d('2027-01-15'), rateBps: 700 };

  it('cumulative matures at 10,719,001 paise', () => {
    const p = projectDeposit({ ...base, product: 'REGULAR_FD', payout: 'CUMULATIVE' });
    expect(p.maturityPaise).toBe(10_719_001n);
    expect(p.interestPaise).toBe(719_001n);
  });

  it('quarterly payout matures at 10,000,000 with payouts 145,753 / 174,520 / 176,439 / 176,438 / 26,849', () => {
    const p = projectDeposit({ ...base, product: 'REGULAR_FD', payout: 'QUARTERLY' });
    expect(p.maturityPaise).toBe(10_000_000n);
    expect(p.payouts.map((x) => [ymd(x.day), x.amountPaise])).toEqual([
      ['2026-03-31', 145_753n],
      ['2026-06-30', 174_520n],
      ['2026-09-30', 176_439n],
      ['2026-12-31', 176_438n],
      ['2027-01-15', 26_849n],
    ]);
    expect(p.interestPaise).toBe(699_999n);
  });

  it('the job (quarter-by-quarter runAccrual resumed from the cursor) replays the projection exactly', () => {
    for (const payout of ['CUMULATIVE', 'QUARTERLY'] as const) {
      const p = projectDeposit({ ...base, product: 'REGULAR_FD', payout });
      const events = [{ day: base.openedOn, amountPaise: base.amountPaise }];
      let accrued = 0n;
      let from = base.openedOn;
      const posted: bigint[] = [];
      const last = base.maturityDay - 1;
      // resume one quarter (or partial) segment at a time, as separate job runs would
      while (from <= last) {
        let to = from;
        while (to < last && !isQuarterEnd(to)) to++;
        const r = runAccrual({ events, fromDay: from, toDay: to, rateBps: 700, accruedMilliPaise: accrued, capitalise: payout === 'CUMULATIVE' });
        for (const post of r.posts) {
          posted.push(post.amountPaise);
          if (payout === 'CUMULATIVE') events.push({ day: post.quarterEnd + 1, amountPaise: post.amountPaise });
        }
        accrued = r.accruedMilliPaise;
        from = to + 1;
      }
      const final = accrued / 1000n;
      const total = posted.reduce((s, x) => s + x, 0n) + final;
      expect(total).toBe(p.interestPaise);
    }
  });
});

describe('rate slabs (ADR-0024 §2) at every boundary', () => {
  it.each([
    [6, null],
    [7, 625],
    [45, 625],
    [46, 650],
    [179, 650],
    [180, 675],
    [364, 675],
    [365, 700],
    [729, 700],
    [730, 725],
    [1094, 725],
    [1095, 710],
    [3653, 710],
  ])('FD %i days → %p bps', (days, bps) => expect(fdSlabBps(days)).toBe(bps));

  it.each([
    [5, null],
    [6, 675],
    [11, 675],
    [12, 700],
    [23, 700],
    [24, 725],
    [35, 725],
    [36, 710],
    [120, 710],
    [121, null],
  ])('RD %i months → %p bps', (months, bps) => expect(rdSlabBps(months)).toBe(bps));
});

describe('dates', () => {
  it('month addition clamps to the month end', () => {
    expect(ymd(addMonthsClamped(d('2026-01-31'), 1))).toBe('2026-02-28');
    expect(ymd(addMonthsClamped(d('2028-01-31'), 1))).toBe('2028-02-29');
    expect(ymd(addMonthsClamped(d('2026-01-15'), 12))).toBe('2027-01-15');
  });

  it('FD maturity = opened + months + days', () => {
    expect(ymd(fdMaturityDay(d('2026-01-15'), 12, 0))).toBe('2027-01-15');
    expect(ymd(fdMaturityDay(d('2026-01-15'), 0, 7))).toBe('2026-01-22');
    expect(ymd(fdMaturityDay(d('2026-01-31'), 1, 3))).toBe('2026-03-03');
  });

  it('RD instalments: #1 on the opening day; then monthly on the opening day, 28th if opened on 29–31', () => {
    expect(ymd(rdDueDay(d('2026-01-15'), 1))).toBe('2026-01-15');
    expect(ymd(rdDueDay(d('2026-01-15'), 3))).toBe('2026-03-15');
    expect(ymd(rdDueDay(d('2026-01-30'), 1))).toBe('2026-01-30');
    expect(ymd(rdDueDay(d('2026-01-30'), 2))).toBe('2026-02-28');
    expect(ymd(rdDueDay(d('2026-01-30'), 3))).toBe('2026-03-28');
    expect(ymd(rdMaturityDay(d('2026-01-15'), 12))).toBe('2027-01-15');
  });

  it('whole months held', () => {
    expect(monthsHeld(d('2026-01-15'), d('2026-05-14'))).toBe(3);
    expect(monthsHeld(d('2026-01-15'), d('2026-05-15'))).toBe(4);
    expect(monthsHeld(d('2026-01-31'), d('2026-02-28'))).toBe(1);
  });

  it('Tax Saver financial year: 31 Mar is the old FY, 1 Apr (IST) the new', () => {
    expect(ymd(fyStartDay(d('2026-03-31')))).toBe('2025-04-01');
    expect(ymd(fyStartDay(d('2026-04-01')))).toBe('2026-04-01');
    // 31 Mar 2026 19:00 UTC is already 1 Apr IST
    expect(ymd(fyStartDay(dayFromIstInstant(new Date('2026-03-31T19:00:00Z'))))).toBe('2026-04-01');
  });
});

describe('premature withdrawal (TD §7, ADR-0024 §8)', () => {
  const opened = d('2026-01-15');

  it('held < 7 days → rate 0 and no interest', () => {
    expect(prematureRateBps('REGULAR_FD', opened, opened + 6)).toBe(0);
    expect(prematureRateBps('RECURRING', opened, opened + 6)).toBe(0);
    const p = projectDeposit({ product: 'REGULAR_FD', payout: 'CUMULATIVE', amountPaise: 10_000_000n, openedOn: opened, maturityDay: opened + 6, rateBps: 0 });
    expect(p.interestPaise).toBe(0n);
  });

  it('FD → FD day slab for days held, minus 1%', () => {
    expect(prematureRateBps('REGULAR_FD', opened, opened + 7)).toBe(525);
    expect(prematureRateBps('REGULAR_FD', opened, opened + 200)).toBe(575);
  });

  it('RD held 4 months → FD day slab − 1% (6.50 − 1.00)', () => {
    expect(prematureRateBps('RECURRING', opened, d('2026-05-20'))).toBe(550);
  });

  it('RD held 7 months → RD month slab − 1% (6.75 − 1.00)', () => {
    expect(prematureRateBps('RECURRING', opened, d('2026-08-20'))).toBe(575);
  });

  it('settlement: under-credited → interest added; payout = balance + X', () => {
    expect(prematureSettlement({ balancePaise: 10_100_000n, creditedPaise: 100_000n, paidOutPaise: 0n, recomputedPaise: 150_000n })).toEqual({
      adjustmentPaise: 50_000n,
      payoutPaise: 10_150_000n,
    });
  });

  it('settlement: over-credited → the excess is recovered from the deposit', () => {
    expect(prematureSettlement({ balancePaise: 10_000_000n, creditedPaise: 0n, paidOutPaise: 300_000n, recomputedPaise: 100_000n })).toEqual({
      adjustmentPaise: -200_000n,
      payoutPaise: 9_800_000n,
    });
  });

  it('settlement: recovery is clamped to the balance (payout never below 0)', () => {
    expect(prematureSettlement({ balancePaise: 1_000n, creditedPaise: 0n, paidOutPaise: 300_000n, recomputedPaise: 0n })).toEqual({
      adjustmentPaise: -1_000n,
      payoutPaise: 0n,
    });
  });
});

describe('RD projection', () => {
  it('counts instalment k from its due date; one instalment behaves like an FD', () => {
    const rd = projectDeposit({ product: 'RECURRING', payout: 'CUMULATIVE', amountPaise: 10_000_000n, openedOn: d('2026-01-15'), maturityDay: d('2027-01-15'), rateBps: 700, instalments: 1 });
    expect(rd.maturityPaise).toBe(10_719_001n);
  });

  it('12 monthly instalments: principal = 12 × instalment and later instalments earn less', () => {
    const rd = projectDeposit({ product: 'RECURRING', payout: 'CUMULATIVE', amountPaise: 100_000n, openedOn: d('2026-01-15'), maturityDay: d('2027-01-15'), rateBps: 700, instalments: 12 });
    expect(rd.principalPaise).toBe(1_200_000n);
    expect(rd.interestPaise > 0n && rd.interestPaise < 1_200_000n * 7n / 100n).toBe(true);
    expect(rd.maturityPaise).toBe(1_200_000n + rd.interestPaise);
  });
});
