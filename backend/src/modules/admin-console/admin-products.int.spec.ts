/**
 * GET /admin/cards, /admin/loans (+ aging), /admin/deposits and their :id routes. TD §5.5-5.7.
 * The sandbox clock is never advanced (shared DB); overdue instalments are created with due
 * dates relative to the clock's IST business date.
 */
import { randomUUID } from 'crypto';
import { istDate } from '../banking/common/money';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { adminCall, creditCardWithOutstanding, debitCard, newCustomer, TestCustomer, useIntApp } from '../../test-support/int-harness';

jest.setTimeout(120_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const CREDIT = 'adm-karan-malhotra';
const COMPLIANCE = 'adm-neha-kulkarni';
const get = (as: string | null, path: string) => adminCall(ctx, as, 'GET', path);

const dayStr = (offset: number) => {
  const t = istDate(ctx.app.get(SandboxClock).now());
  return new Date(Date.parse(`${t}T00:00:00Z`) + offset * 86_400_000);
};

describe('GET /admin/cards and /admin/cards/:id', () => {
  it('lists with last four only, credit limit/outstanding, counts; detail has controls, transactions, statements', async () => {
    const c = await newCustomer(ctx, 'Cardera');
    const debit = await debitCard(ctx, c.id, c.accountId);
    const { card } = await creditCardWithOutstanding(ctx, c.id, 1_250_000n, '9911');
    await ctx.prisma.cardTransaction.create({
      data: {
        cardId: card.id,
        accountId: card.accountId,
        channel: 'POS',
        merchant: 'Sandbox Grocers',
        international: false,
        amountPaise: 5_000n,
        status: 'DECLINED',
        declineCode: 'ACCOUNT_RESTRICTED',
        businessDate: dayStr(0),
        idempotencyKey: randomUUID(),
      },
    });
    await ctx.prisma.cardStatement.create({
      data: { creditAccountId: card.accountId, periodStart: dayStr(-60), periodEnd: dayStr(-31), statementDate: dayStr(-30), dueDate: dayStr(-10), statementBalancePaise: 1_000n, minimumDuePaise: 500n },
    });

    const r = await get(OPS, `/admin/cards?customerId=${c.id}`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.counts).toMatchObject({ total: 2, active: 2, locked: 0, blocked: 0, debit: 1, credit: 1 });
    const credit = r.body.items.find((i: { kind: string }) => i.kind === 'CREDIT');
    expect(Object.keys(credit).sort()).toEqual(
      ['accountNumber', 'blockReason', 'blockedAt', 'creditLimitPaise', 'customer', 'expiry', 'id', 'issuedAt', 'kind', 'outstandingPaise', 'panLast4', 'product', 'status'].sort(),
    );
    expect(credit).toMatchObject({ panLast4: '9911', expiry: '08/30', creditLimitPaise: 30_000_000, outstandingPaise: 1_250_000, product: 'Signature Credit Card' });
    const dRow = r.body.items.find((i: { id: string }) => i.id === debit.id);
    expect(dRow).toMatchObject({ kind: 'DEBIT', creditLimitPaise: null, outstandingPaise: null });
    expect(JSON.stringify(r.body)).not.toMatch(/pinHash|"pan"|cvv/i);

    const d = await get(OPS, `/admin/cards/${card.id}`);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ holderName: 'IT TEST', pinSet: false, replacesCardId: null, applicationReference: null });
    expect(d.body.controls).toEqual({ onlineEnabled: true, internationalEnabled: false, contactlessEnabled: true, atmLimitPaise: 0, posLimitPaise: 20_000_000, onlineLimitPaise: 20_000_000, contactlessLimitPaise: 500_000 });
    expect(d.body.recentTransactions[0]).toMatchObject({ merchant: 'Sandbox Grocers', declineCode: 'ACCOUNT_RESTRICTED', declineText: 'Card declined: account restricted' });
    expect(d.body.statements).toHaveLength(1);
    expect(d.body.statements[0]).toMatchObject({ statementBalancePaise: 1_000, minimumDuePaise: 500 });
    expect((await get(OPS, `/admin/cards/${debit.id}`)).body.statements).toEqual([]);
  });
  it('filters, 400s, 404 and 403', async () => {
    const c = await newCustomer(ctx, 'Cardfilt');
    const dc = await debitCard(ctx, c.id, c.accountId, '7777');
    expect((await get(OPS, `/admin/cards?q=${dc.panLast4}&customerId=${c.id}&kind=DEBIT&status=ACTIVE`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/cards?customerId=${c.id}&kind=CREDIT`)).body.total).toBe(0);
    expect((await get(OPS, '/admin/cards?kind=GOLD')).status).toBe(400);
    expect((await get(OPS, '/admin/cards?sort=panLast4')).status).toBe(400);
    expect((await get(OPS, `/admin/cards/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/cards/nope')).status).toBe(400);
    expect((await get(COMPLIANCE, '/admin/cards')).body.code).toBe('PERMISSION_DENIED');
    expect((await get(CREDIT, '/admin/cards')).status).toBe(200);
  });
});

async function loanFor(c: TestCustomer, opts: { overdueDaysAgo?: number; failure?: string } = {}) {
  const loan = await ctx.prisma.loan.create({
    data: {
      loanNumber: `LN${String(Math.floor(Math.random() * 1e10)).padStart(10, '0')}`,
      customerId: c.id,
      applicationId: randomUUID(),
      productCode: 'PL',
      principalPaise: 10_000_000n,
      rateBps: 1200,
      tenureMonths: 12,
      emiPaise: 888_000n,
      processingFeePaise: 100_000n,
      emiDay: 5,
      repaymentAccountId: c.accountId,
      disbursedOn: dayStr(-100),
      disbursalJournalId: randomUUID(),
      outstandingPrincipalPaise: 9_000_000n,
    },
  });
  const mk = (seq: number, due: Date, status: 'PAID' | 'OVERDUE' | 'SCHEDULED') => ({
    loanId: loan.id,
    seq,
    dueDate: due,
    emiPaise: 888_000n,
    principalPaise: 800_000n,
    interestPaise: 88_000n,
    openingPrincipalPaise: 10_000_000n,
    closingPrincipalPaise: 9_200_000n,
    status,
    paidOn: status === 'PAID' ? due : null,
  });
  const od = opts.overdueDaysAgo;
  await ctx.prisma.loanInstalment.createMany({
    data: [mk(1, dayStr(-70), 'PAID'), ...(od ? [mk(2, dayStr(-od), 'OVERDUE')] : [mk(2, dayStr(-5), 'PAID')]), mk(3, dayStr(20), 'SCHEDULED')],
  });
  if (od) {
    await ctx.prisma.loanRepayment.create({
      data: { loanId: loan.id, kind: 'EMI', attemptedOn: dayStr(-1), amountPaise: 888_000n, principalPaise: 800_000n, interestPaise: 88_000n, fromAccountId: c.accountId, status: 'FAILED', failureCode: opts.failure ?? 'INSUFFICIENT_FUNDS' },
    });
  }
  return loan;
}

describe('GET /admin/loans, /aging, /:id', () => {
  it('list: overdue fields, lastFailureReason, customerStatus, counts, filters and sorts', async () => {
    const c = await newCustomer(ctx, 'Loanera');
    const bad = await loanFor(c, { overdueDaysAgo: 40 });
    const ok = await loanFor(c);
    const r = await get(OPS, `/admin/loans?customerId=${c.id}&sort=dpd_desc`);
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([bad.id, ok.id]);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      ['closeReason', 'customer', 'customerStatus', 'daysPastDue', 'disbursedOn', 'emiPaise', 'id', 'lastFailureReason', 'loanNumber', 'nextDueDate', 'outstandingPrincipalPaise', 'overdue', 'overdueAmountPaise', 'principalPaise', 'productCode', 'productName', 'rateBps', 'status', 'tenureMonths'].sort(),
    );
    expect(r.body.items[0]).toMatchObject({ overdue: true, daysPastDue: 40, overdueAmountPaise: 888_000, lastFailureReason: 'Insufficient funds', customerStatus: 'ACTIVE', productName: 'Personal Loan' });
    expect(r.body.items[1]).toMatchObject({ overdue: false, daysPastDue: 0, overdueAmountPaise: 0, lastFailureReason: null });
    expect(r.body.counts).toEqual({ total: 2, active: 2, closed: 0, overdue: 1 });
    expect(r.body.outstandingPrincipalPaise).toBe(18_000_000);
    expect((await get(OPS, `/admin/loans?customerId=${c.id}&overdue=true`)).body.items.map((i: { id: string }) => i.id)).toEqual([bad.id]);
    expect((await get(OPS, `/admin/loans?q=${bad.loanNumber}`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/loans?customerId=${c.id}&sort=outstanding_desc&productCode=PL&status=ACTIVE`)).body.total).toBe(2);
    expect((await get(OPS, '/admin/loans?overdue=x')).status).toBe(400);
    expect((await get(OPS, '/admin/loans?productCode=ZZ')).status).toBe(400);
    expect((await get(COMPLIANCE, '/admin/loans')).body.code).toBe('PERMISSION_DENIED');
  });

  it('aging has four buckets and places the 40-day loan in 31-60; /aging is not captured by :id', async () => {
    const c = await newCustomer(ctx, 'Agera');
    const before = await get(OPS, '/admin/loans/aging');
    expect(before.status).toBe(200);
    await loanFor(c, { overdueDaysAgo: 40 });
    const after = await get(CREDIT, '/admin/loans/aging');
    expect(after.body.asOf).toBe(istDate(ctx.app.get(SandboxClock).now()));
    expect(after.body.buckets.map((b: { key: string }) => b.key)).toEqual(['1-30', '31-60', '61-90', '90+']);
    const b = (r: typeof before, k: string) => r.body.buckets.find((x: { key: string }) => x.key === k);
    expect(b(after, '31-60').loans).toBeGreaterThanOrEqual(b(before, '31-60').loans + 1);
    expect(b(after, '31-60').overduePaise).toBeGreaterThanOrEqual(b(before, '31-60').overduePaise + 888_000);
    expect((await get(COMPLIANCE, '/admin/loans/aging')).status).toBe(403);
  });

  it('detail adds the schedule and repayments newest first; 404, 400, 403', async () => {
    const c = await newCustomer(ctx, 'Loandet');
    const l = await loanFor(c, { overdueDaysAgo: 3, failure: 'ACCOUNT_RESTRICTED' });
    const r = await get(OPS, `/admin/loans/${l.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: l.id, emiDay: 5, processingFeePaise: 100_000, repaymentAccountNumber: c.accountNumber, applicationReference: null, lastFailureReason: 'Account restricted' });
    expect(r.body.instalments.map((i: { seq: number }) => i.seq)).toEqual([1, 2, 3]);
    expect(r.body.instalments[1]).toMatchObject({ status: 'OVERDUE', paidOn: null });
    expect(r.body.repayments[0]).toMatchObject({ kind: 'EMI', status: 'FAILED', failureCode: 'ACCOUNT_RESTRICTED', failureText: 'Account restricted' });
    expect((await get(OPS, `/admin/loans/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/loans/xx')).status).toBe(400);
    expect((await get(COMPLIANCE, `/admin/loans/${l.id}`)).status).toBe(403);
  });
});

describe('GET /admin/deposits and /:id', () => {
  async function deposit(c: TestCustomer, product: 'REGULAR_FD' | 'RECURRING') {
    const n = `0042${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
    const acc = await ctx.prisma.account.create({ data: { customerId: c.id, type: 'DEPOSIT', accountNumber: `DP-${n}-${randomUUID().slice(0, 4)}` } });
    const d = await ctx.prisma.deposit.create({
      data: {
        depositNumber: n + randomUUID().slice(0, 3),
        customerId: c.id,
        product,
        payout: 'CUMULATIVE',
        ledgerAccountId: acc.id,
        linkedAccountId: c.accountId,
        rateBps: 700,
        principalPaise: 5_000_000n,
        instalmentPaise: product === 'RECURRING' ? 500_000n : null,
        tenureMonths: 12,
        openedOn: dayStr(-30),
        maturityDate: dayStr(335),
        projectedMaturityPaise: 5_350_000n,
        paidInPaise: 5_000_000n,
        accruedMilliPaise: 12_345_678n,
      },
    });
    if (product === 'RECURRING') {
      await ctx.prisma.rdInstalment.createMany({ data: [1, 2].map((seq) => ({ depositId: d.id, seq, dueDate: dayStr(seq * 30), amountPaise: 500_000n })) });
    }
    return d;
  }

  it('lists with the exact shape and counts; detail has accrual floor, RD instalments only for RDs', async () => {
    const c = await newCustomer(ctx, 'Depera');
    const fd = await deposit(c, 'REGULAR_FD');
    const rd = await deposit(c, 'RECURRING');
    const r = await get(OPS, `/admin/deposits?customerId=${c.id}&sort=maturity_asc`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      ['customer', 'depositNumber', 'id', 'linkedAccountNumber', 'maturityDate', 'openedOn', 'paidInPaise', 'payout', 'principalPaise', 'product', 'projectedMaturityPaise', 'rateBps', 'status'].sort(),
    );
    expect(r.body.items[0].linkedAccountNumber).toBe(c.accountNumber);
    expect(r.body.counts).toEqual({ total: 2, active: 2, matured: 0, closedPremature: 0, activePrincipalPaise: 10_000_000 });
    expect((await get(CREDIT, `/admin/deposits?q=${fd.depositNumber}&product=REGULAR_FD&status=ACTIVE`)).body.total).toBe(1);
    expect((await get(OPS, '/admin/deposits?status=X')).status).toBe(400);

    const d = await get(OPS, `/admin/deposits/${fd.id}`);
    expect(d.body).toMatchObject({ tenureMonths: 12, tenureExtraDays: 0, instalmentPaise: null, accruedInterestPaise: 12_345, interestCreditedPaise: 0, closedOn: null, closingPayoutPaise: null, instalments: [] });
    const dr = await get(OPS, `/admin/deposits/${rd.id}`);
    expect(dr.body.instalmentPaise).toBe(500_000);
    expect(dr.body.instalments.map((i: { seq: number }) => i.seq)).toEqual([1, 2]);
    expect(dr.body.instalments[0]).toMatchObject({ status: 'SCHEDULED', paidOn: null });
    expect((await get(OPS, `/admin/deposits/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/deposits/x')).status).toBe(400);
    expect((await get(COMPLIANCE, `/admin/deposits/${fd.id}`)).body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /admin/applications: productCode filter and eligibilityChecks (TD §5.9)', () => {
  it('filters by productCode and returns structured checks beside the free-text reasons', async () => {
    const c = await newCustomer(ctx, 'Appera');
    const mk = (productCode: 'PL' | 'HL', reasons: string[]) =>
      ctx.prisma.application.create({
        data: {
          reference: `NXL-IT-${randomUUID().slice(0, 10)}`,
          customerId: c.id,
          type: 'LOAN',
          productCode,
          amountPaise: 10_000_000n,
          tenureMonths: 12,
          rateBps: 1200,
          emiPaise: 888_000n,
          sandboxScore: 700,
          ageYears: 30,
          existingEmiPaise: 0n,
          foirBps: 5500,
          monthlyIncomePaise: 8_000_000n,
          recommendation: 'REFER',
          recommendationReasons: reasons,
          submittedAt: new Date(),
          idempotencyKey: randomUUID(),
        },
      });
    const pl = await mk('PL', ['SCORE_680_749', 'FOIR_50_65']);
    await mk('HL', ['SCORE_680_749', 'FOIR_50_65']);
    const list = await get(CREDIT, `/admin/applications?customerId=${c.id}&productCode=PL`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([pl.id]);
    expect((await get(CREDIT, `/admin/applications?customerId=${c.id}&productCode=PL,HL`)).body.total).toBe(2);
    expect((await get(CREDIT, '/admin/applications?productCode=ZZ')).status).toBe(400);
    const d = await get(CREDIT, `/admin/applications/${pl.id}`);
    expect(d.body.recommendationReasons).toEqual(['SCORE_680_749', 'FOIR_50_65']);
    expect(d.body.eligibilityChecks.map((x: { label: string; result: string }) => [x.label, x.result])).toEqual([
      ['Age', 'PASS'],
      ['Credit score', 'REVIEW'],
      ['Repayment burden (FOIR)', 'REVIEW'],
    ]);
    expect(Object.keys(d.body.eligibilityChecks[0]).sort()).toEqual(['detail', 'label', 'result']);
  });
});
