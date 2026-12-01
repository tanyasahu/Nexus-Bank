/**
 * GET /banking/overview totals + comingUp and GET /banking/insights with
 * Module 03 ledger accounts (cards-loans-deposits technical-design §5.1,
 * §9.2 items 8 and 9; §13 "Overview"). Card/deposit/loan postings are made
 * directly through LedgerService as fixtures: those services are Phase B.
 */
import { JournalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  call,
  creditCardWithOutstanding,
  IntApp,
  newCustomer,
  productLedgerAccount,
  TestCustomer,
  useIntApp,
} from '../../../test-support/int-harness';
import { BankingBootstrapService, SYSTEM } from '../bootstrap/banking-bootstrap.service';
import { istDate } from '../common/money';
import { COMING_UP_PROVIDERS, ComingUpItem, ComingUpProvider, Registry } from '../common/registries';
import { LedgerService } from '../ledger/ledger.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

jest.setTimeout(90_000);
const ctx: IntApp = useIntApp();

const sys = (code: string) => ctx.app.get(BankingBootstrapService).systemAccountId(code);
const post = (type: JournalType, lines: Array<[string, bigint]>, category: string | null = null) =>
  ctx.app.get(LedgerService).post({
    type,
    description: `IT ${type}`,
    category,
    lines: lines.map(([accountId, amountPaise]) => ({ accountId, amountPaise, narration: `IT ${type}` })),
  });

const overview = async (c: TestCustomer) => {
  const r = await call(ctx, c.id, 'GET', '/banking/overview');
  expect(r.status).toBe(200);
  return r.body;
};

const RUPEE = 100n;
const CARD_ID = randomUUID();
const LOAN_ID = randomUUID();
const DEPOSIT_ID = randomUUID();

describe('Overview totals (TD §9.2 item 8)', () => {
  it('opening an FD from savings: totalBalance drops, deposits rise, relationship value and tier unchanged, changeThisMonth shows the drop', async () => {
    const c = await newCustomer(ctx, 'Fdo');
    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    const before = await overview(c);
    expect(before.totals).toMatchObject({ depositsPaise: 0, relationshipValuePaise: before.totals.totalBalancePaise });

    await post(JournalType.DEPOSIT_FUNDING, [[c.accountId, -20_000n * RUPEE], [dep.id, 20_000n * RUPEE]]);
    const after = await overview(c);
    expect(after.totals).toEqual({
      totalBalancePaise: before.totals.totalBalancePaise - 2_000_000,
      changeThisMonthPaise: before.totals.changeThisMonthPaise - 2_000_000,
      depositsPaise: 2_000_000,
      relationshipValuePaise: before.totals.relationshipValuePaise,
    });
    expect(after.customer.tier).toBe(before.customer.tier);
  });

  it('₹6,00,000 in savings plus a ₹5,00,000 FD is PRIVILEGE (tier comes from relationship value)', async () => {
    const c = await newCustomer(ctx, 'Pri');
    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    await post(JournalType.OPENING, [[await sys(SYSTEM.FUNDING), -10_00_000n * RUPEE], [c.accountId, 10_00_000n * RUPEE]]);
    await post(JournalType.DEPOSIT_FUNDING, [[c.accountId, -5_00_000n * RUPEE], [dep.id, 5_00_000n * RUPEE]]);
    const o = await overview(c);
    expect(o.totals).toMatchObject({ totalBalancePaise: 6_00_000 * 100, depositsPaise: 5_00_000 * 100, relationshipValuePaise: 11_00_000 * 100 });
    expect(o.customer.tier).toBe('PRIVILEGE');
  });

  it('CREDIT_CARD balances never count, and CLOSED deposit accounts don’t either', async () => {
    const c = await newCustomer(ctx, 'Ccx');
    const before = await overview(c);
    await creditCardWithOutstanding(ctx, c.id, 50_000n * RUPEE); // a ₹50,000 card purchase this month
    const closed = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    await post(JournalType.OPENING, [[await sys(SYSTEM.FUNDING), -1_000n * RUPEE], [closed.id, 1_000n * RUPEE]]);
    await ctx.prisma.account.update({ where: { id: closed.id }, data: { status: 'CLOSED' } });
    const after = await overview(c);
    expect(after.totals).toEqual(before.totals);
    expect(after.accounts.map((a: { id: string }) => a.id)).toEqual([c.accountId]);
  });
});

describe('Overview comingUp (TD §5.1, §9.2 item 9)', () => {
  it('merges schedules and registered providers within [today, today + 30 days] IST, sorted by date, with autoPay; no 5-item cap', async () => {
    const c = await newCustomer(ctx, 'Cup');
    const now = ctx.app.get(SandboxClock).now();
    const today = istDate(now);
    const day = (n: number) => istDate(new Date(Date.parse(`${today}T12:00:00+05:30`) + n * 86_400_000));
    const runAt = (n: number) => new Date(`${day(n)}T09:00:00+05:30`);
    for (const n of [29, 1, 3, 7, 14, 21, 31, 45]) {
      await ctx.prisma.scheduledTransfer.create({
        data: {
          customerId: c.id,
          fromAccountId: c.accountId,
          beneficiaryId: randomUUID(),
          amountPaise: 1_000n + BigInt(n),
          mode: 'INTERNAL',
          frequency: 'MONTHLY',
          dayOfMonth: 1,
          nextRunAt: runAt(n),
          status: 'ACTIVE',
          idempotencyKey: randomUUID(),
        },
      });
    }

    const asked: Array<[string, string, string]> = [];
    const provider: ComingUpProvider = {
      async comingUp(customerId, from, to): Promise<ComingUpItem[]> {
        if (customerId !== c.id) return [];
        asked.push([customerId, from, to]);
        return [
          { kind: 'CARD_BILL', title: 'Signature Credit Card bill', amountPaise: 250_000, date: day(2), autoPay: false, cardId: CARD_ID, loanId: null, depositId: null },
          { kind: 'EMI', title: 'Personal Loan EMI', amountPaise: 1_949_900, date: day(0), autoPay: true, cardId: null, loanId: LOAN_ID, depositId: null },
          { kind: 'RD_INSTALMENT', title: 'RD instalment', amountPaise: 500_000, date: day(31), autoPay: true, cardId: null, loanId: null, depositId: DEPOSIT_ID }, // outside
        ];
      },
    };
    ctx.app.get<Registry<ComingUpProvider>>(COMING_UP_PROVIDERS).register(provider);

    const o = await overview(c);
    expect(asked).toEqual([[c.id, today, day(30)]]);
    const summary = o.comingUp.map((i: ComingUpItem) => [i.kind, istDate(new Date(i.date)), i.autoPay]);
    expect(summary).toEqual([
      ['EMI', day(0), true],
      ['SCHEDULED', day(1), true],
      ['CARD_BILL', day(2), false],
      ['SCHEDULED', day(3), true],
      ['SCHEDULED', day(7), true],
      ['SCHEDULED', day(14), true],
      ['SCHEDULED', day(21), true],
      ['SCHEDULED', day(29), true],
    ]);
    expect(o.comingUp[1]).toEqual({ kind: 'SCHEDULED', title: 'Transfer to payee', amountPaise: 1_001, date: runAt(1).toISOString(), autoPay: true, cardId: null, loanId: null, depositId: null });
    // Provider items pass through unchanged, deep-link ids included (TD §5.1 revision b).
    expect(o.comingUp[0]).toMatchObject({ kind: 'EMI', loanId: LOAN_ID, cardId: null, depositId: null });
    expect(o.comingUp[2]).toMatchObject({ kind: 'CARD_BILL', cardId: CARD_ID, loanId: null, depositId: null });
  });
});

describe('Insights with Module 03 journal types (TD §9.2 item 8)', () => {
  it('bank accounts only; loans and own-money deposit moves are neither income nor spending; card bill, EMI and card spends are spending; deposit interest is income', async () => {
    const c = await newCustomer(ctx, 'Ins');
    const thisMonth = (b: { monthly: Array<{ month: string; inPaise: number; outPaise: number }> }) => b.monthly[b.monthly.length - 1];
    const cats = (b: { categories: Array<{ category: string; amountPaise: number }> }) =>
      Object.fromEntries(b.categories.map((x) => [x.category, x.amountPaise]));
    const before = (await call(ctx, c.id, 'GET', '/banking/insights')).body;

    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    const { account: card } = await creditCardWithOutstanding(ctx, c.id, 5_000n * RUPEE);
    await post(JournalType.LOAN_DISBURSAL, [[await sys(SYSTEM.LOAN_FUNDING), -50_000n * RUPEE], [c.accountId, 50_000n * RUPEE]]);
    await post(JournalType.DEPOSIT_FUNDING, [[c.accountId, -10_000n * RUPEE], [dep.id, 10_000n * RUPEE]]);
    await post(JournalType.CARD_BILL, [[c.accountId, -3_000n * RUPEE], [card.id, 3_000n * RUPEE]], 'Credit card bill');
    await post(JournalType.LOAN_REPAYMENT, [
      [c.accountId, -2_000n * RUPEE],
      [await sys(SYSTEM.LOAN_FUNDING), 1_500n * RUPEE],
      [await sys(SYSTEM.LOAN_INTEREST), 500n * RUPEE],
    ]);
    await post(JournalType.CARD_PURCHASE, [[c.accountId, -700n * RUPEE], [await sys(SYSTEM.CARD_SETTLEMENT), 700n * RUPEE]]);
    await post(JournalType.DEPOSIT_INTEREST, [[await sys(SYSTEM.INTEREST), -400n * RUPEE], [c.accountId, 400n * RUPEE]]);
    await post(JournalType.DEPOSIT_MATURITY, [[dep.id, -10_000n * RUPEE], [c.accountId, 10_000n * RUPEE]]);

    const after = (await call(ctx, c.id, 'GET', '/banking/insights')).body;
    expect(thisMonth(after).inPaise - thisMonth(before).inPaise).toBe(40_000);
    expect(thisMonth(after).outPaise - thisMonth(before).outPaise).toBe(300_000 + 200_000 + 70_000);
    const b = cats(before);
    const a = cats(after);
    const delta = Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - (b[k] ?? 0)]).filter(([, v]) => v !== 0));
    expect(delta).toEqual({ 'Credit card bill': 300_000, 'Loan EMI': 200_000, 'Card spends': 70_000 });
  });
});

describe('Customer identity comes only from the session (ADR-0040 §5)', () => {
  it('an x-customer-id header no longer grants access (403), even for an activated customer', async () => {
    const c = await newCustomer(ctx, 'Hdr');
    const r = await fetch(`${ctx.base}/banking/overview`, { headers: { 'x-customer-id': c.id } });
    expect(r.status).toBe(403);
    expect((await call(ctx, c.id, 'GET', '/banking/overview')).status).toBe(200);
  });
});
