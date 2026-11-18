/**
 * Deposits HTTP + job integration (cards-loans-deposits TD §5.5, §6, §13:
 * [B4] double confirm, [B5] RD vs premature ×20 and maturity-day refusal,
 * [B7] job replay of the exact fixture, Tax Saver cap concurrency).
 *
 * Time: SandboxClock.now() is stubbed on THIS app instance only (never
 * persisted). Jobs are driven through their per-entity entry points
 * (collectOne / accrueDeposit / matureOne — the exact code each job runs per
 * deposit) so a faked future date never touches other suites' deposits.
 */
import { JournalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { call, key, newCustomer, productLedgerAccount, TestCustomer, useIntApp } from '../../../test-support/int-harness';
import { parseYmd } from './deposit-math';
import { DepositsJobs } from './deposits.jobs';
import { AuditService } from '../../customer-identity/audit/audit.service';

jest.setTimeout(240_000);
const ctx = useIntApp();

let fakeNow: Date | null = null;
const setToday = (ymd: string, time = '10:00:00') => {
  fakeNow = new Date(`${ymd}T${time}+05:30`);
};
const jobs = () => ctx.app.get(DepositsJobs);
const day = parseYmd;

beforeAll(() => {
  const clock = ctx.app.get(SandboxClock);
  const real = clock.now.bind(clock);
  jest.spyOn(clock, 'now').mockImplementation(() => (fakeNow ? new Date(fakeNow) : real()));
});
afterEach(() => {
  fakeNow = null;
});

async function topUp(accountId: string, paise: bigint) {
  const funding = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.FUNDING);
  await ctx.app.get(LedgerService).post({
    type: JournalType.SAMPLE,
    description: 'Test top-up',
    lines: [
      { accountId: funding, amountPaise: -paise, narration: 'Test' },
      { accountId, amountPaise: paise, narration: 'Test top-up' },
    ],
  });
}
async function drain(accountId: string) {
  const a = await ctx.prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  if (a.balancePaise <= 0n) return;
  const ext = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.EXTERNAL);
  await ctx.app.get(LedgerService).post({
    type: JournalType.SAMPLE,
    description: 'Test drain',
    lines: [
      { accountId, amountPaise: -a.balancePaise, narration: 'Test drain' },
      { accountId: ext, amountPaise: a.balancePaise, narration: 'Test' },
    ],
  });
}
const balance = async (id: string) => (await ctx.prisma.account.findUniqueOrThrow({ where: { id } })).balancePaise;
async function reconciles(id: string) {
  const s = await ctx.prisma.ledgerPosting.aggregate({ where: { accountId: id }, _sum: { amountPaise: true } });
  expect(s._sum.amountPaise ?? 0n).toBe(await balance(id));
}

const confirm = (c: TestCustomer, actionId: string, otp: string) =>
  call(ctx, c.id, 'POST', `/product-actions/${actionId}/confirm`, { otp }, { 'idempotency-key': key() });

async function openDeposit(c: TestCustomer, body: Record<string, unknown>) {
  const created = await call(ctx, c.id, 'POST', '/deposits', { fundingAccountId: c.accountId, ...body }, { 'idempotency-key': key() });
  expect(created.status).toBe(201);
  const r = await confirm(c, created.body.actionId, created.body.devOtp);
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ status: 'DONE', kind: 'DEPOSIT_OPEN', failureCode: null });
  return r.body.result as { id: string; depositNumber: string; projectedMaturityPaise: number };
}

const FIXTURE_FD = { product: 'REGULAR_FD', amountPaise: 10_000_000, tenureMonths: 12, tenureDays: 0 };

describe('catalogue', () => {
  it('GET /deposits/products: typed payoutOptions, SWEEP_FD unavailable', async () => {
    const c = await newCustomer(ctx, 'Dpro');
    const r = await call(ctx, c.id, 'GET', '/deposits/products');
    expect(r.status).toBe(200);
    expect(r.body.map((p: { code: string }) => p.code)).toEqual(['REGULAR_FD', 'TAX_SAVER_FD', 'RECURRING', 'SWEEP_FD']);
    expect(r.body[0].payoutOptions).toEqual(['CUMULATIVE', 'QUARTERLY']);
    expect(r.body[3]).toMatchObject({ available: false, unavailableReason: 'Not available in this sandbox', payoutOptions: [] });
  });

  it('GET /deposits/rates lists FD day slabs, Tax Saver and RD month slabs', async () => {
    const c = await newCustomer(ctx, 'Drat');
    const r = await call(ctx, c.id, 'GET', '/deposits/rates');
    expect(r.status).toBe(200);
    expect(r.body).toContainEqual({ product: 'REGULAR_FD', fromDays: 730, toDays: 1094, rateBps: 725 });
    expect(r.body).toContainEqual({ product: 'TAX_SAVER_FD', fromMonths: 60, toMonths: 60, rateBps: 700 });
    expect(r.body).toContainEqual({ product: 'RECURRING', fromMonths: 36, toMonths: 120, rateBps: 710 });
  });

  it('every deposit route → 403 for a customer who is not activated', async () => {
    const c = await ctx.prisma.customer.create({
      data: { authIdentityId: `it-${randomUUID()}`, email: `it-${randomUUID()}@test.nexus.local`, mobile: `8${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`, firstName: 'Nact', lastName: 'Test' },
    });
    const id = randomUUID();
    for (const [m, p] of [
      ['GET', '/deposits/products'],
      ['GET', '/deposits/rates'],
      ['GET', '/deposits/quote?product=REGULAR_FD&amountPaise=1000000&tenureMonths=12'],
      ['GET', '/deposits'],
      ['GET', `/deposits/${id}`],
      ['GET', `/deposits/${id}/premature-quote`],
      ['POST', '/deposits'],
      ['POST', `/deposits/${id}/premature-withdrawal`],
    ]) {
      const r = await call(ctx, c.id, m, p, m === 'POST' ? {} : undefined, { 'idempotency-key': key() });
      expect({ p, status: r.status }).toEqual({ p, status: 403 });
    }
  });
});

describe('GET /deposits/quote', () => {
  let c: TestCustomer;
  beforeAll(async () => {
    c = await newCustomer(ctx, 'Dquo');
  });
  const q = (params: Record<string, string | number>) =>
    call(ctx, c.id, 'GET', `/deposits/quote?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`);

  it('[B7] fixture: cumulative 10,719,001; quarterly 10,000,000 with Σ payouts 699,999', async () => {
    setToday('2026-01-15');
    const cum = await q({ ...FIXTURE_FD, payout: 'CUMULATIVE' });
    expect(cum.status).toBe(200);
    expect(cum.body).toEqual({
      rateBps: 700,
      openedOn: '2026-01-15',
      maturityDate: '2027-01-15',
      projectedMaturityPaise: 10_719_001,
      projectedInterestPaise: 719_001,
      quarterlyPayoutEstimatePaise: null,
      taxSaverRemainingThisFyPaise: null,
    });
    const qtr = await q({ ...FIXTURE_FD, payout: 'QUARTERLY' });
    expect(qtr.body).toMatchObject({ projectedMaturityPaise: 10_000_000, projectedInterestPaise: 699_999, quarterlyPayoutEstimatePaise: 174_520 });
  });

  it('RD and Tax Saver quotes', async () => {
    const rd = await q({ product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 12 });
    expect(rd.status).toBe(200);
    expect(rd.body.rateBps).toBe(700);
    expect(rd.body.projectedMaturityPaise).toBeGreaterThan(1_200_000);
    const ts = await q({ product: 'TAX_SAVER_FD', amountPaise: 5_000_000, tenureMonths: 60 });
    expect(ts.body).toMatchObject({ rateBps: 700, taxSaverRemainingThisFyPaise: 15_000_000 });
  });

  it.each([
    [{ product: 'REGULAR_FD', amountPaise: 999_999, tenureMonths: 12 }, 'AMOUNT_TOO_LOW'],
    [{ product: 'REGULAR_FD', amountPaise: 1_000_000, tenureMonths: 0, tenureDays: 6 }, 'TENURE_OUT_OF_RANGE'],
    [{ product: 'REGULAR_FD', amountPaise: 1_000_000, tenureMonths: 121 }, 'TENURE_OUT_OF_RANGE'],
    [{ product: 'REGULAR_FD', amountPaise: 1_000_000, tenureMonths: 5, payout: 'QUARTERLY' }, 'PAYOUT_NOT_ALLOWED'],
    [{ product: 'RECURRING', instalmentPaise: 50_000, tenureMonths: 12, payout: 'QUARTERLY' }, 'PAYOUT_NOT_ALLOWED'],
    [{ product: 'RECURRING', instalmentPaise: 50_050, tenureMonths: 12 }, 'INSTALMENT_STEP'],
    [{ product: 'RECURRING', instalmentPaise: 40_000, tenureMonths: 12 }, 'AMOUNT_TOO_LOW'],
    [{ product: 'RECURRING', instalmentPaise: 50_000, tenureMonths: 5 }, 'TENURE_OUT_OF_RANGE'],
    [{ product: 'TAX_SAVER_FD', amountPaise: 1_000_000, tenureMonths: 12 }, 'TENURE_OUT_OF_RANGE'],
    [{ product: 'TAX_SAVER_FD', amountPaise: 15_000_100, tenureMonths: 60 }, 'TAX_SAVER_FY_CAP'],
  ])('%j → 422 %s', async (params, code) => {
    const r = await q(params as Record<string, string | number>);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe(code);
  });

  it('missing amount → 400', async () => {
    expect((await q({ product: 'REGULAR_FD', tenureMonths: 12 })).status).toBe(400);
  });
});

describe('open (DEPOSIT_OPEN) + list + detail', () => {
  it('opens a cumulative FD: OTP confirm, savings debited, DP- account funded, audit + notification', async () => {
    const c = await newCustomer(ctx, 'Dopn');
    const before = await balance(c.accountId);
    const fd = await openDeposit(c, { ...FIXTURE_FD, amountPaise: 3_000_000, payout: 'CUMULATIVE' });
    expect(fd.depositNumber).toMatch(/^0042\d{6}$/);
    expect(await balance(c.accountId)).toBe(before - 3_000_000n);
    const d = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: fd.id } });
    const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
    expect(acct).toMatchObject({ type: 'DEPOSIT', accountNumber: `DP-${fd.depositNumber}`, balancePaise: 3_000_000n });
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'DEPOSIT_OPENED' } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'DEPOSIT_OPENED' } })).toBe(1);

    const list = await call(ctx, c.id, 'GET', '/deposits');
    expect(list.status).toBe(200);
    expect(list.body.summary).toMatchObject({ fixedCount: 1, recurringCount: 0, principalInvestedPaise: 3_000_000, averageRateBps: 700 });
    expect(list.body.items[0]).toMatchObject({ id: fd.id, productName: 'Regular FD', progress: { done: 0, total: 12, unit: 'months' } });

    const det = await call(ctx, c.id, 'GET', `/deposits/${fd.id}`);
    expect(det.status).toBe(200);
    expect(det.body).toMatchObject({ prematureAllowed: true, lockedUntil: null, instalments: null, linkedAccount: { id: c.accountId } });
    expect(det.body.linkedAccount.accountNumberMasked).toMatch(/^XXXX XXXX \d{4}$/);
    expect(det.body.transactions).toHaveLength(1);
    expect(det.body.transactions[0]).toMatchObject({ amountPaise: 3_000_000, status: 'SUCCESS' });
  });

  it('a repeated Idempotency-Key on POST /deposits returns the same action', async () => {
    const c = await newCustomer(ctx, 'Didm');
    const k = key();
    const body = { ...FIXTURE_FD, amountPaise: 1_000_000, fundingAccountId: c.accountId };
    const a = await call(ctx, c.id, 'POST', '/deposits', body, { 'idempotency-key': k });
    const b = await call(ctx, c.id, 'POST', '/deposits', body, { 'idempotency-key': k });
    expect(b.body).toEqual(a.body);
    expect(await ctx.prisma.productAction.count({ where: { customerId: c.id } })).toBe(1);
    expect((await call(ctx, c.id, 'POST', '/deposits', body)).status).toBe(400); // key required
  });

  it('funding account rules: own DEPOSIT ledger account → 422 ACCOUNT_NOT_ELIGIBLE; another customer’s → 404; INSUFFICIENT_FUNDS', async () => {
    const c = await newCustomer(ctx, 'Dfnd');
    const other = await newCustomer(ctx, 'Doth');
    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    const post = (cust: TestCustomer, fundingAccountId: string, amountPaise = 1_000_000) =>
      call(ctx, cust.id, 'POST', '/deposits', { ...FIXTURE_FD, amountPaise, fundingAccountId }, { 'idempotency-key': key() });
    const ne = await post(c, dep.id);
    expect(ne.status).toBe(422);
    expect(ne.body.code).toBe('ACCOUNT_NOT_ELIGIBLE');
    expect((await post(other, dep.id)).status).toBe(404);
    expect((await post(other, c.accountId)).status).toBe(404);
    const poor = await post(c, c.accountId, 100_000_000);
    expect(poor.body.code).toBe('INSUFFICIENT_FUNDS');
    const low = await post(c, c.accountId, 10);
    expect(low.body.code).toBe('AMOUNT_TOO_LOW');
  });

  it('confirm re-validates: funds gone after create → FAILED INSUFFICIENT_FUNDS, no deposit, audit PRODUCT_ACTION_FAILED', async () => {
    const c = await newCustomer(ctx, 'Dref');
    const created = await call(ctx, c.id, 'POST', '/deposits', { ...FIXTURE_FD, amountPaise: 1_000_000, fundingAccountId: c.accountId }, { 'idempotency-key': key() });
    await drain(c.accountId);
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.body).toMatchObject({ status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS', result: null });
    expect(await ctx.prisma.deposit.count({ where: { customerId: c.id } })).toBe(0);
    expect(await ctx.prisma.account.count({ where: { customerId: c.id, type: 'DEPOSIT' } })).toBe(0);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'PRODUCT_ACTION_FAILED' } })).toBe(1);
  });

  it('[B4] two simultaneous confirms → identical bodies, one deposit, one journal, one audit row; later confirm replays', async () => {
    const c = await newCustomer(ctx, 'Dbfr');
    const created = await call(ctx, c.id, 'POST', '/deposits', { ...FIXTURE_FD, amountPaise: 2_000_000, fundingAccountId: c.accountId }, { 'idempotency-key': key() });
    const [a, b] = await Promise.all([confirm(c, created.body.actionId, created.body.devOtp), confirm(c, created.body.actionId, created.body.devOtp)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(a.body.status).toBe('DONE');
    expect(await ctx.prisma.deposit.count({ where: { customerId: c.id } })).toBe(1);
    const d = await ctx.prisma.deposit.findFirstOrThrow({ where: { customerId: c.id } });
    expect(await ctx.prisma.ledgerPosting.count({ where: { accountId: d.ledgerAccountId } })).toBe(1);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'DEPOSIT_OPENED' } })).toBe(1);
    const third = await confirm(c, created.body.actionId, '000000');
    expect(third.body).toEqual(a.body);
  });

  it('Tax Saver: two simultaneous ₹1,00,000 opens → exactly one FAILED TAX_SAVER_FY_CAP', async () => {
    const c = await newCustomer(ctx, 'Dtax');
    await topUp(c.accountId, 20_000_000n);
    const body = { product: 'TAX_SAVER_FD', amountPaise: 10_000_000, tenureMonths: 60, payout: 'QUARTERLY', fundingAccountId: c.accountId };
    const a = await call(ctx, c.id, 'POST', '/deposits', body, { 'idempotency-key': key() });
    const b = await call(ctx, c.id, 'POST', '/deposits', body, { 'idempotency-key': key() });
    const res = await Promise.all([confirm(c, a.body.actionId, a.body.devOtp), confirm(c, b.body.actionId, b.body.devOtp)]);
    expect(res.map((r) => r.body.status).sort()).toEqual(['DONE', 'FAILED']);
    expect(res.find((r) => r.body.status === 'FAILED')!.body.failureCode).toBe('TAX_SAVER_FY_CAP');
    const det = await call(ctx, c.id, 'GET', `/deposits/${res.find((r) => r.body.status === 'DONE')!.body.result.id}`);
    expect(det.body).toMatchObject({ prematureAllowed: false, lockedUntil: det.body.maturityDate });
    const pq = await call(ctx, c.id, 'GET', `/deposits/${det.body.id}/premature-quote`);
    expect(pq.body.code).toBe('PREMATURE_NOT_ALLOWED');
    const pw = await call(ctx, c.id, 'POST', `/deposits/${det.body.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
    expect(pw.body.code).toBe('PREMATURE_NOT_ALLOWED');
  });

  it('Tax Saver FY cap resets across 31 Mar → 1 Apr (IST)', async () => {
    const c = await newCustomer(ctx, 'Dfyc');
    await topUp(c.accountId, 40_000_000n);
    setToday('2026-03-31', '23:00:00');
    await openDeposit(c, { product: 'TAX_SAVER_FD', amountPaise: 15_000_000, tenureMonths: 60 });
    const full = await call(ctx, c.id, 'GET', '/deposits/quote?product=TAX_SAVER_FD&amountPaise=1000000&tenureMonths=60');
    expect(full.body.code).toBe('TAX_SAVER_FY_CAP');
    setToday('2026-04-01', '00:30:00');
    const fresh = await call(ctx, c.id, 'GET', '/deposits/quote?product=TAX_SAVER_FD&amountPaise=1000000&tenureMonths=60');
    expect(fresh.body.taxSaverRemainingThisFyPaise).toBe(15_000_000);
  });

  it('unknown and not-owned ids → 404 with the same body; a non-UUID → 400', async () => {
    const c = await newCustomer(ctx, 'D404');
    const other = await newCustomer(ctx, 'D40b');
    const fd = await openDeposit(c, { ...FIXTURE_FD, amountPaise: 1_000_000 });
    for (const suffix of ['', '/premature-quote']) {
      const unknown = await call(ctx, other.id, 'GET', `/deposits/${randomUUID()}${suffix}`);
      const theirs = await call(ctx, other.id, 'GET', `/deposits/${fd.id}${suffix}`);
      expect(unknown.status).toBe(404);
      expect(theirs.body).toEqual(unknown.body);
    }
    const pw = await call(ctx, other.id, 'POST', `/deposits/${fd.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
    expect(pw.status).toBe(404);
    expect((await call(ctx, c.id, 'GET', '/deposits/not-a-uuid')).status).toBe(400);
  });
});

describe('[B7] scheduler jobs on the exact fixture', () => {
  async function fixtureFd(payout: 'CUMULATIVE' | 'QUARTERLY') {
    const c = await newCustomer(ctx, payout === 'CUMULATIVE' ? 'Djcu' : 'Djqu');
    await topUp(c.accountId, 10_000_000n);
    setToday('2026-01-15');
    const fd = await openDeposit(c, { ...FIXTURE_FD, payout });
    return { c, fd, d: await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: fd.id } }) };
  }

  it('cumulative: quarterly capitalisation, crash-safe re-runs, maturity pays exactly 10,719,001 and closes the DP- account', async () => {
    const { c, fd, d } = await fixtureFd('CUMULATIVE');
    expect(fd.projectedMaturityPaise).toBe(10_719_001);
    const afterOpen = await balance(c.accountId);

    setToday('2026-04-10');
    await jobs().accrueDeposit(d.id, day('2026-04-10'));
    await jobs().accrueDeposit(d.id, day('2026-04-10')); // re-run on the same date: no double post
    let row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.interestCreditedPaise).toBe(145_753n);
    const q1 = await ctx.prisma.ledgerPosting.findMany({ where: { accountId: d.ledgerAccountId, journalEntry: { type: 'DEPOSIT_INTEREST' } } });
    expect(q1).toHaveLength(1);
    expect(q1[0].valueDate.toISOString()).toBe('2026-03-31T18:30:00.000Z'); // istStart(1 Apr)
    expect(row.lastAccruedOn!.toISOString().slice(0, 10)).toBe('2026-04-09');

    // "crash" between quarter posts: segments resume from the saved cursor
    setToday('2026-10-05');
    await jobs().accrueDeposit(d.id, day('2026-10-05'));
    row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
    expect(await ctx.prisma.ledgerPosting.count({ where: { accountId: d.ledgerAccountId, journalEntry: { type: 'DEPOSIT_INTEREST' } } })).toBe(3);

    setToday('2027-01-15');
    await jobs().matureOne(d.id, day('2027-01-15'));
    await jobs().matureOne(d.id, day('2027-01-15')); // idempotent
    row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
    expect(row).toMatchObject({ status: 'MATURED', closingPayoutPaise: 10_719_001n, interestCreditedPaise: 719_001n });
    expect(await balance(c.accountId)).toBe(afterOpen + 10_719_001n);
    const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
    expect(acct).toMatchObject({ status: 'CLOSED', balancePaise: 0n });
    await reconciles(d.ledgerAccountId);
    await reconciles(c.accountId);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'DEPOSIT_MATURED' } })).toBe(1);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'DEPOSIT_INTEREST_CREDITED' } })).toBe(4);
    const det = await call(ctx, c.id, 'GET', `/deposits/${d.id}`);
    expect(det.body).toMatchObject({ status: 'MATURED', closingPayoutPaise: 10_719_001, prematureAllowed: false, closedOn: '2027-01-15' });
  });

  it('quarterly payout: payouts 145,753 / 174,520 / 176,439 / 176,438 to the linked account, final 26,849 at maturity', async () => {
    const { c, d } = await fixtureFd('QUARTERLY');
    setToday('2027-01-15');
    // maturity alone completes the accrual inside its own transaction (job 8 not run first)
    await jobs().matureOne(d.id, day('2027-01-15'));
    const payouts = await ctx.prisma.ledgerPosting.findMany({
      where: { accountId: c.accountId, journalEntry: { type: { in: ['DEPOSIT_INTEREST', 'DEPOSIT_MATURITY'] } }, narration: { contains: 'interest' } },
      orderBy: [{ valueDate: 'asc' }, { createdAt: 'asc' }],
    });
    expect(payouts.map((p) => p.amountPaise)).toEqual([145_753n, 174_520n, 176_439n, 176_438n, 26_849n]);
    const row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
    expect(row).toMatchObject({ status: 'MATURED', closingPayoutPaise: 10_000_000n, interestPaidOutPaise: 699_999n });
    const det = await call(ctx, c.id, 'GET', `/deposits/${d.id}`);
    expect(det.body.transactions.filter((t: { description: string }) => t.description.startsWith('FD interest'))).toHaveLength(4);
    await reconciles(c.accountId);
  });
});

describe('premature withdrawal', () => {
  it('Regular FD: quote → action → OTP → payout equals the quote; DP- account closed', async () => {
    const c = await newCustomer(ctx, 'Dpre');
    setToday('2026-01-15');
    const fd = await openDeposit(c, { ...FIXTURE_FD, amountPaise: 5_000_000 });
    const d = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: fd.id } });
    setToday('2026-05-15');
    await jobs().accrueDeposit(d.id, day('2026-05-15')); // Q1 capitalised at 7.00%; will be partly recovered
    const quote = await call(ctx, c.id, 'GET', `/deposits/${fd.id}/premature-quote`);
    expect(quote.status).toBe(200);
    expect(quote.body).toMatchObject({ asOf: '2026-05-15', daysHeld: 120, appliedRateBps: 550 });
    expect(quote.body.interestAlreadyCreditedPaise).toBeGreaterThan(0);
    const before = await balance(c.accountId);
    const created = await call(ctx, c.id, 'POST', `/deposits/${fd.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
    expect(created.status).toBe(201);
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.body).toMatchObject({ status: 'DONE', kind: 'DEPOSIT_PREMATURE', result: { depositId: fd.id, payoutPaise: quote.body.payoutPaise } });
    expect(r.body.result.creditedToAccountMasked).toMatch(/^XXXX XXXX \d{4}$/);
    expect(await balance(c.accountId)).toBe(before + BigInt(quote.body.payoutPaise));
    expect(quote.body.payoutPaise).toBe(5_000_000 + quote.body.recomputedInterestPaise);
    const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
    expect(acct).toMatchObject({ status: 'CLOSED', balancePaise: 0n });
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'DEPOSIT_PREMATURE_WITHDRAWN' } })).toBe(1);
    const again = await call(ctx, c.id, 'GET', `/deposits/${fd.id}/premature-quote`);
    expect(again.body.code).toBe('INVALID_STATE');
  });

  it('N7: a recovery (negative adjustment) is reflected in the deposit interest figures', async () => {
    const c = await newCustomer(ctx, 'Dn7');
    setToday('2026-01-15');
    const fd = await openDeposit(c, { ...FIXTURE_FD, amountPaise: 5_000_000, tenureMonths: 24 });
    setToday('2026-11-15');
    await jobs().accrueDeposit(fd.id, day('2026-11-15')); // Q1-Q3 capitalised at the contracted rate
    const quote = await call(ctx, c.id, 'GET', `/deposits/${fd.id}/premature-quote`);
    expect(quote.body.recomputedInterestPaise).toBeLessThan(quote.body.interestAlreadyCreditedPaise); // a recovery
    const created = await call(ctx, c.id, 'POST', `/deposits/${fd.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
    expect((await confirm(c, created.body.actionId, created.body.devOtp)).body.status).toBe('DONE');
    const closed = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: fd.id } });
    expect(Number(closed.interestCreditedPaise + closed.interestPaidOutPaise)).toBe(quote.body.recomputedInterestPaise);
    const detail = await call(ctx, c.id, 'GET', `/deposits/${fd.id}`);
    expect(detail.body.interestCreditedPaise).toBe(quote.body.recomputedInterestPaise);
  });

  it('[B5] on maturityDate (job not run) → 422 INVALID_STATE; an action created the day before → FAILED INVALID_STATE', async () => {
    const c = await newCustomer(ctx, 'Dmat');
    setToday('2026-01-15');
    const fd = await openDeposit(c, { product: 'REGULAR_FD', amountPaise: 1_000_000, tenureMonths: 0, tenureDays: 30 });
    setToday('2026-02-13', '23:58:00'); // OTP (5 min) still valid just after midnight
    const created = await call(ctx, c.id, 'POST', `/deposits/${fd.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
    expect(created.status).toBe(201);
    setToday('2026-02-14', '00:01:00');
    const q = await call(ctx, c.id, 'GET', `/deposits/${fd.id}/premature-quote`);
    expect(q.status).toBe(422);
    expect(q.body.code).toBe('INVALID_STATE');
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.body).toMatchObject({ status: 'FAILED', failureCode: 'INVALID_STATE' });
    expect((await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: fd.id } })).status).toBe('ACTIVE');
  });
});

describe('recurring deposits', () => {
  it('open → #1 collected at opening; #2 collected on its due date; failure → OVERDUE → retried next day; coming-up items', async () => {
    const c = await newCustomer(ctx, 'Drd1');
    setToday('2026-01-15');
    const rd = await openDeposit(c, { product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 6 });
    expect(rd.depositNumber).toMatch(/^0081\d{6}$/);
    const d = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: rd.id } });
    let insts = await ctx.prisma.rdInstalment.findMany({ where: { depositId: d.id }, orderBy: { seq: 'asc' } });
    expect(insts.map((i) => i.status)).toEqual(['PAID', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED']);

    const up = await jobs().comingUp(c.id, '2026-02-01', '2026-03-03');
    expect(up).toEqual([
      { kind: 'RD_INSTALMENT', title: `RD instalment 2/6 · ${rd.depositNumber}`, amountPaise: 100_000, date: '2026-02-15', autoPay: true, cardId: null, loanId: null, depositId: d.id },
    ]);

    setToday('2026-02-15');
    expect(await jobs().collectOne(d.id, insts[1].id, day('2026-02-15'))).toBe(true);
    // same-day re-run: no second attempt
    expect(await jobs().collectOne(d.id, insts[1].id, day('2026-02-15'))).toBe(true);
    insts = await ctx.prisma.rdInstalment.findMany({ where: { depositId: d.id }, orderBy: { seq: 'asc' } });
    expect(insts[1].status).toBe('PAID');
    expect((await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } })).paidInPaise).toBe(200_000n);

    await drain(c.accountId);
    setToday('2026-03-15');
    expect(await jobs().collectOne(d.id, insts[2].id, day('2026-03-15'))).toBe(false);
    let i3 = await ctx.prisma.rdInstalment.findUniqueOrThrow({ where: { id: insts[2].id } });
    expect(i3.status).toBe('OVERDUE');
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'RD_INSTALMENT_FAILED' } })).toBe(1);
    expect(await jobs().collectOne(d.id, insts[2].id, day('2026-03-15'))).toBe(true); // already attempted today: skipped
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'RD_INSTALMENT_FAILED' } })).toBe(1);
    const overdue = await jobs().comingUp(c.id, '2026-03-16', '2026-04-15');
    expect(overdue[0]).toMatchObject({ date: '2026-03-16', title: `RD instalment 3/6 · ${rd.depositNumber}` });

    await topUp(c.accountId, 1_000_000n);
    setToday('2026-03-16');
    expect(await jobs().collectOne(d.id, insts[2].id, day('2026-03-16'))).toBe(true);
    i3 = await ctx.prisma.rdInstalment.findUniqueOrThrow({ where: { id: insts[2].id } });
    expect(i3.status).toBe('PAID');
    const list = await call(ctx, c.id, 'GET', '/deposits');
    expect(list.body.items[0].progress).toEqual({ done: 3, total: 6, unit: 'instalments' });
    const det = await call(ctx, c.id, 'GET', `/deposits/${d.id}`);
    expect(det.body.instalments.map((x: { status: string }) => x.status)).toEqual(['PAID', 'PAID', 'PAID', 'SCHEDULED', 'SCHEDULED', 'SCHEDULED']);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'RD_INSTALMENT_COLLECTED' } })).toBe(2);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'RD_INSTALMENT_FAILED' } })).toBe(1);
  });

  it('an RD with every instalment collected on its due date matures at exactly projectedMaturityPaise; missed ones are forfeited', async () => {
    const c = await newCustomer(ctx, 'Drd2');
    setToday('2026-01-15');
    const rd = await openDeposit(c, { product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 6 });
    const d = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: rd.id } });
    const insts = await ctx.prisma.rdInstalment.findMany({ where: { depositId: d.id }, orderBy: { seq: 'asc' } });
    for (const i of insts.slice(1)) {
      const due = i.dueDate.toISOString().slice(0, 10);
      setToday(due);
      await jobs().accrueDeposit(d.id, day(due));
      expect(await jobs().collectOne(d.id, i.id, day(due))).toBe(true);
    }
    const before = await balance(c.accountId);
    setToday('2026-07-15');
    await jobs().accrueDeposit(d.id, day('2026-07-15'));
    await jobs().matureOne(d.id, day('2026-07-15'));
    const row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.status).toBe('MATURED');
    expect(row.closingPayoutPaise).toBe(BigInt(rd.projectedMaturityPaise));
    expect(await balance(c.accountId)).toBe(before + BigInt(rd.projectedMaturityPaise));

    // a second RD whose later instalments are never collected
    setToday('2026-01-15');
    const rd2 = await openDeposit(c, { product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 6 });
    const d2 = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: rd2.id } });
    setToday('2026-07-15');
    await jobs().matureOne(d2.id, day('2026-07-15'));
    const s = await ctx.prisma.rdInstalment.groupBy({ by: ['status'], where: { depositId: d2.id }, _count: { _all: true } });
    expect(Object.fromEntries(s.map((x) => [x.status, x._count._all]))).toEqual({ PAID: 1, FORFEITED: 5 });
    const r2 = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d2.id } });
    expect(r2.closingPayoutPaise! > 100_000n && r2.closingPayoutPaise! < BigInt(rd2.projectedMaturityPaise)).toBe(true);
  });

  it('RD premature under 6 months uses the FD day slab − 1%', async () => {
    const c = await newCustomer(ctx, 'Drd3');
    setToday('2026-01-15');
    const rd = await openDeposit(c, { product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 12 });
    setToday('2026-05-20');
    const q = await call(ctx, c.id, 'GET', `/deposits/${rd.id}/premature-quote`);
    expect(q.body).toMatchObject({ daysHeld: 125, appliedRateBps: 550 });
  });

  it('[B5] RD instalment vs premature withdrawal, raced ×20', async () => {
    const c = await newCustomer(ctx, 'Drac');
    await topUp(c.accountId, 5_000_000n);
    for (let n = 0; n < 20; n++) {
      setToday('2026-01-15');
      const rd = await openDeposit(c, { product: 'RECURRING', instalmentPaise: 100_000, tenureMonths: 12 });
      const d = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: rd.id } });
      const inst2 = await ctx.prisma.rdInstalment.findFirstOrThrow({ where: { depositId: d.id, seq: 2 } });
      setToday('2026-02-15');
      const created = await call(ctx, c.id, 'POST', `/deposits/${rd.id}/premature-withdrawal`, {}, { 'idempotency-key': key() });
      const linkedBefore = await balance(c.accountId);
      const [, conf] = await Promise.all([jobs().collectOne(d.id, inst2.id, day('2026-02-15')), confirm(c, created.body.actionId, created.body.devOtp)]);
      expect(conf.body.status).toBe('DONE');
      const row = await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: d.id } });
      expect(row.status).toBe('CLOSED_PREMATURE');
      const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
      expect(acct).toMatchObject({ status: 'CLOSED', balancePaise: 0n });
      const i2 = await ctx.prisma.rdInstalment.findUniqueOrThrow({ where: { id: inst2.id } });
      expect(['PAID', 'FORFEITED']).toContain(i2.status);
      const debited = i2.status === 'PAID' ? 100_000n : 0n;
      // 31 days held → FD slab 6.25% − 1% on what was paid in
      expect(BigInt(conf.body.result.payoutPaise)).toBe(row.closingPayoutPaise);
      expect(row.closingPayoutPaise! >= row.paidInPaise).toBe(true); // penalised interest never negative
      expect(row.paidInPaise).toBe(100_000n + debited);
      expect(await balance(c.accountId)).toBe(linkedBefore - debited + BigInt(conf.body.result.payoutPaise));
      await reconciles(c.accountId);
      await reconciles(d.ledgerAccountId);
    }
  });
});

describe('ADR-0037 audit atomicity', () => {
  it('DEPOSIT_OPEN: a failing audit write rolls the deposit and its funding back', async () => {
    const c = await newCustomer(ctx, 'Datm');
    await topUp(c.accountId, 20_000_000n);
    const before = await balance(c.accountId);
    const created = await call(ctx, c.id, 'POST', '/deposits', { fundingAccountId: c.accountId, ...FIXTURE_FD }, { 'idempotency-key': key() });
    const audit = ctx.app.get(AuditService);
    const real = audit.write.bind(audit);
    const spy = jest.spyOn(audit, 'write').mockImplementation((input, tx) => {
      if (input.action === 'DEPOSIT_OPENED') throw new Error('audit down');
      return real(input, tx);
    });
    try {
      expect((await confirm(c, created.body.actionId, created.body.devOtp)).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await ctx.prisma.deposit.count({ where: { customerId: c.id } })).toBe(0);
    expect(await balance(c.accountId)).toBe(before);
    expect((await ctx.prisma.productAction.findUniqueOrThrow({ where: { id: created.body.actionId } })).status).toBe('AWAITING_OTP');
  });
});
