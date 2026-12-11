/**
 * Cross-module enforcement of customer status (TD §6, §9.2 "Freeze enforcement"):
 * the freeze must hold through every money path in Modules 02 and 03, reads stay
 * open, and CLOSED is refused at the guard and at login. Real AppModule, real DB.
 * The sandbox clock is never advanced; due dates are moved onto "today" as fixtures.
 */
import { JournalType } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { adminCall, call, creditCardWithOutstanding, key, newCustomer, TestCustomer, useIntApp } from '../../../test-support/int-harness';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { billAmountPaise } from '../../banking/common/banking-rules';
import { istDate } from '../../banking/common/money';
import { InterestService } from '../../banking/interest/interest.service';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { SchedulesService } from '../../banking/schedules/schedules.service';
import { sandboxScore } from '../../cards-loans-deposits/applications/recommendation';
import { DepositsJobs } from '../../cards-loans-deposits/deposits/deposits.jobs';
import { dateOnly } from '../../cards-loans-deposits/loans/loan-math';
import { LoansJobs } from '../../cards-loans-deposits/loans/loans.jobs';
import { ActivationService } from '../activation/activation.service';

jest.setTimeout(240_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const KARAN = 'adm-karan-malhotra';

const setStatus = async (c: { id: string }, toStatus: string) => {
  const r = await adminCall(ctx, OPS, 'POST', `/admin/customers/${c.id}/status`, { toStatus, reason: 'Enforcement test' }, { 'idempotency-key': key() });
  expect(r.status).toBe(200);
};
const pay = (c: TestCustomer, body: Record<string, unknown>) => call(ctx, c.id, 'POST', '/banking/payments', body, { 'idempotency-key': key() });
const confirm = (c: TestCustomer, p: { paymentId: string; devOtp: string }) =>
  call(ctx, c.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: p.devOtp }, { 'idempotency-key': key() });
const bal = async (id: string) => (await ctx.prisma.account.findUniqueOrThrow({ where: { id } })).balancePaise;
/**
 * An INTERNAL transfer body from `from` to `to` (payee row created as a fixture).
 * These tests used kind=UPI until Module 08 moved UPI to /upi (ADR-0043 §3);
 * an internal transfer exercises the same Module 02 freeze paths.
 */
async function xfer(from: TestCustomer, to: TestCustomer, amountPaise = 10_000) {
  const b = await ctx.prisma.beneficiary.create({
    data: { customerId: from.id, name: 'Pal', accountNumber: to.accountNumber, ifsc: 'NXBK0000123', bankName: 'NEXUS', kind: 'INTERNAL', internalAccountId: to.accountId },
  });
  return { kind: 'TRANSFER', fromAccountId: from.accountId, beneficiaryId: b.id, mode: 'INTERNAL', amountPaise };
}

async function fund(accountId: string, paise: bigint) {
  const src = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.FUNDING);
  await ctx.app.get(LedgerService).post({
    type: JournalType.SAMPLE,
    description: 'Test funding',
    lines: [
      { accountId: src, amountPaise: -paise, narration: 'Test funding' },
      { accountId, amountPaise: paise, narration: 'Test funding' },
    ],
  });
}

async function scoredCustomer(minScore = 800) {
  let id = randomUUID();
  while (sandboxScore(id) < minScore) id = randomUUID();
  const tag = id.replace(/-/g, '').slice(0, 12);
  await ctx.prisma.customer.create({
    data: {
      id,
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `7${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: 'Frz',
      lastName: `Test${tag.slice(0, 6)}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'APPROVED',
    },
  });
  await ctx.prisma.kycSubmission.create({ data: { customerId: id, step: 'review', personalInfo: { dob: '1990-01-01' }, address: {}, documents: {}, status: 'APPROVED' } });
  await ctx.app.get(ActivationService).recompute(id);
  const a = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: id, isPrimary: true } });
  return { id, accountId: a.id, upiId: null as string | null, accountNumber: a.accountNumber } as TestCustomer;
}

const loanBody = (c: TestCustomer) => ({
  productCode: 'PL',
  amountPaise: 60_000_000,
  tenureMonths: 36,
  purpose: 'Home renovation',
  employmentType: 'SALARIED',
  monthlyIncomePaise: 20_000_000,
  disbursalAccountId: c.accountId,
  consent: true,
});

describe('DEBIT_FROZEN', () => {
  let c: TestCustomer;
  let other: TestCustomer;
  beforeAll(async () => {
    c = await newCustomer(ctx, 'Dfz');
    other = await newCustomer(ctx, 'Dfo');
  });

  it('quote and create are refused for every payment kind with DEBIT_FROZEN, nothing is created', async () => {
    const beneficiary = await ctx.prisma.beneficiary.create({
      data: { customerId: c.id, name: 'Pal', accountNumber: other.accountNumber, ifsc: 'NXBK0000123', bankName: 'NEXUS', kind: 'INTERNAL', internalAccountId: other.accountId },
    });
    const { card } = await creditCardWithOutstanding(ctx, c.id, 100_000n);
    await setStatus(c, 'DEBIT_FROZEN');
    const before = await ctx.prisma.payment.count({ where: { customerId: c.id } });
    const bodies = [
      { kind: 'TRANSFER', fromAccountId: c.accountId, beneficiaryId: beneficiary.id, mode: 'INTERNAL', amountPaise: 10_000 },
      { kind: 'BILL', fromAccountId: c.accountId, billerId: 'bescom', consumerNumber: '12345', amountPaise: Number(billAmountPaise('bescom', '12345')) },
      { kind: 'CARD_BILL', fromAccountId: c.accountId, cardId: card.id, amountPaise: 50_000 },
    ];
    for (const b of bodies) {
      const q = await call(ctx, c.id, 'POST', '/banking/payments/quote', b);
      expect({ kind: b.kind, status: q.status, code: q.body.code }).toEqual({ kind: b.kind, status: 422, code: 'DEBIT_FROZEN' });
      const r = await pay(c, b);
      expect({ kind: b.kind, status: r.status, code: r.body.code }).toEqual({ kind: b.kind, status: 422, code: 'DEBIT_FROZEN' });
    }
    expect(await ctx.prisma.payment.count({ where: { customerId: c.id } })).toBe(before);
  });

  it('an incoming payment from another customer still lands', async () => {
    const before = await bal(c.accountId);
    const p = (await pay(other, await xfer(other, c, 12_300))).body;
    const done = await confirm(other, p);
    expect(done.body.status).toBe('SUCCESS');
    expect(await bal(c.accountId)).toBe(before + 12_300n);
  });

  it('a payment created before the freeze fails at confirm with ACCOUNT_RESTRICTED and moves no money', async () => {
    const d = await newCustomer(ctx, 'Dfc');
    const target = await newCustomer(ctx, 'Dft');
    const p = (await pay(d, await xfer(d, target))).body;
    expect(p.status).toBe('AWAITING_OTP');
    await setStatus(d, 'DEBIT_FROZEN');
    const before = await bal(d.accountId);
    const done = await confirm(d, p);
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('FAILED');
    const row = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: p.paymentId } });
    expect(row.failureCode).toBe('ACCOUNT_RESTRICTED');
    expect(row.journalEntryId).toBeNull();
    expect(await bal(d.accountId)).toBe(before);
  });

  it('schedule create is refused; a due scheduled run becomes a FAILED payment with ACCOUNT_RESTRICTED', async () => {
    const d = await newCustomer(ctx, 'Dfs');
    const t = await newCustomer(ctx, 'Dfu');
    const b = await ctx.prisma.beneficiary.create({
      data: { customerId: d.id, name: 'Pal', accountNumber: t.accountNumber, ifsc: 'NXBK0000123', bankName: 'NEXUS', kind: 'INTERNAL', internalAccountId: t.accountId },
    });
    const sched = await ctx.prisma.scheduledTransfer.create({
      data: {
        customerId: d.id,
        fromAccountId: d.accountId,
        beneficiaryId: b.id,
        amountPaise: 10_000n,
        mode: 'INTERNAL',
        frequency: 'ONCE',
        dayOfMonth: 1,
        nextRunAt: new Date(Date.now() - 60_000),
        runsTotal: 1,
        status: 'ACTIVE',
        idempotencyKey: key(),
      },
    });
    await setStatus(d, 'DEBIT_FROZEN');
    const create = await call(
      ctx,
      d.id,
      'POST',
      '/banking/schedules',
      { fromAccountId: d.accountId, beneficiaryId: b.id, mode: 'INTERNAL', amountPaise: 10_000, frequency: 'ONCE', startDate: istDate(new Date(Date.now() + 86_400_000)) },
      { 'idempotency-key': key() },
    );
    expect(create.status).toBe(422);
    expect(create.body.code).toBe('DEBIT_FROZEN');

    const before = await bal(d.accountId);
    await ctx.app.get(SchedulesService).runDue();
    const failed = await ctx.prisma.payment.findFirst({ where: { customerId: d.id, status: 'FAILED' } });
    expect(failed?.failureCode).toBe('ACCOUNT_RESTRICTED');
    expect(await bal(d.accountId)).toBe(before);
    expect((await ctx.prisma.scheduledTransfer.findUniqueOrThrow({ where: { id: sched.id } })).status).toBe('COMPLETED');
  });

  it('opening a savings account and a deposit are refused with CUSTOMER_RESTRICTED', async () => {
    const d = await newCustomer(ctx, 'Dfa');
    await fund(d.accountId, 20_000_000n);
    await setStatus(d, 'DEBIT_FROZEN');
    const acct = await call(ctx, d.id, 'POST', '/banking/accounts', { type: 'SAVINGS' }, { 'idempotency-key': key() });
    expect({ status: acct.status, code: acct.body.code }).toEqual({ status: 422, code: 'CUSTOMER_RESTRICTED' });
    const dep = await call(
      ctx,
      d.id,
      'POST',
      '/deposits',
      { fundingAccountId: d.accountId, product: 'REGULAR_FD', amountPaise: 10_000_000, tenureMonths: 12, tenureDays: 0 },
      { 'idempotency-key': key() },
    );
    expect({ status: dep.status, code: dep.body.code }).toEqual({ status: 422, code: 'CUSTOMER_RESTRICTED' });
  });

  it('a card purchase is recorded as a decline ACCOUNT_RESTRICTED and no money moves', async () => {
    const d = await newCustomer(ctx, 'Dfk');
    const card = (await call(ctx, d.id, 'GET', '/cards')).body.find((x: { kind: string }) => x.kind === 'DEBIT');
    await setStatus(d, 'DEBIT_FROZEN');
    const before = await bal(d.accountId);
    const r = await call(
      ctx,
      d.id,
      'POST',
      `/cards/${card.id}/simulate-purchase`,
      { merchant: 'Sandbox Grocers', amountPaise: 10_000, channel: 'POS', international: false },
      { 'idempotency-key': key() },
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'DECLINED', declineCode: 'ACCOUNT_RESTRICTED', declineText: 'Card declined: account restricted' });
    expect(await bal(d.accountId)).toBe(before);
  });

  it('new loan and card applications are refused with CUSTOMER_RESTRICTED', async () => {
    const d = await scoredCustomer();
    await setStatus(d, 'DEBIT_FROZEN');
    const loan = await call(ctx, d.id, 'POST', '/loans/applications', loanBody(d), { 'idempotency-key': key() });
    expect({ status: loan.status, code: loan.body.code }).toEqual({ status: 422, code: 'CUSTOMER_RESTRICTED' });
    const card = await call(
      ctx,
      d.id,
      'POST',
      '/cards/applications',
      { productCode: 'CC_SIGNATURE', employmentType: 'SALARIED', monthlyIncomePaise: 20_000_000, consent: true },
      { 'idempotency-key': key() },
    );
    expect({ status: card.status, code: card.body.code }).toEqual({ status: 422, code: 'CUSTOMER_RESTRICTED' });
  });

  it('approving an open application is refused for a frozen customer; decline still works', async () => {
    const d = await scoredCustomer();
    const a = await call(ctx, d.id, 'POST', '/loans/applications', loanBody(d), { 'idempotency-key': key() });
    expect(a.status).toBe(201);
    await setStatus(d, 'DEBIT_FROZEN');
    const approve = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.body.id}/approve`, { note: 'Looks fine' }, { 'idempotency-key': key() });
    expect({ status: approve.status, code: approve.body.code }).toEqual({ status: 422, code: 'CUSTOMER_RESTRICTED' });
    const decline = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.body.id}/decline`, { note: 'Not now' }, { 'idempotency-key': key() });
    expect(decline.status).toBe(200);
    expect(decline.body.status).toBe('DECLINED');
  });

  it('an EMI collected while debit-frozen becomes OVERDUE with ACCOUNT_RESTRICTED', async () => {
    const d = await scoredCustomer();
    const a = await call(ctx, d.id, 'POST', '/loans/applications', loanBody(d), { 'idempotency-key': key() });
    const ok = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.body.id}/approve`, { note: 'Fine' }, { 'idempotency-key': key() });
    expect(ok.status).toBe(200);
    const loanId = ok.body.loanId as string;
    // EMI 1 due today
    const today = dateOnly(istDate(ctx.app.get(SandboxClock).now()));
    const rows = await ctx.prisma.loanInstalment.findMany({ where: { loanId }, orderBy: { seq: 'asc' } });
    for (const r of rows) {
      await ctx.prisma.loanInstalment.update({
        where: { id: r.id },
        data: { dueDate: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + r.seq - 1, today.getUTCDate())) },
      });
    }
    await setStatus(d, 'DEBIT_FROZEN');
    const before = await bal(d.accountId);
    const outcome = await ctx.app.get(LoansJobs).collectOne(rows[0], today);
    expect(outcome).toBe('FAILED');
    const inst = await ctx.prisma.loanInstalment.findUniqueOrThrow({ where: { id: rows[0].id } });
    expect(inst.status).toBe('OVERDUE');
    const rep = await ctx.prisma.loanRepayment.findFirstOrThrow({ where: { loanId, instalmentId: rows[0].id } });
    expect(rep).toMatchObject({ status: 'FAILED', failureCode: 'ACCOUNT_RESTRICTED' });
    expect(await bal(d.accountId)).toBe(before);
  });

  it('reads stay open and overview exposes customer.restriction', async () => {
    const d = await newCustomer(ctx, 'Dfr');
    const ov0 = await call(ctx, d.id, 'GET', '/banking/overview');
    expect(ov0.body.customer.restriction).toBeNull();
    await setStatus(d, 'DEBIT_FROZEN');
    const ov = await call(ctx, d.id, 'GET', '/banking/overview');
    expect(ov.status).toBe(200);
    expect(ov.body.customer.restriction).toBe('DEBIT_FROZEN');
    for (const p of ['/banking/accounts', '/banking/transactions', '/cards', '/banking/notifications']) {
      expect({ p, status: (await call(ctx, d.id, 'GET', p)).status }).toEqual({ p, status: 200 });
    }
  });
});

describe('TOTAL_FROZEN', () => {
  it('incoming payment fails for the sender (ACCOUNT_RESTRICTED), restore makes everything work again', async () => {
    const frozen = await newCustomer(ctx, 'Tfz');
    const sender = await newCustomer(ctx, 'Tfs');
    await setStatus(frozen, 'TOTAL_FROZEN');
    const senderBefore = await bal(sender.accountId);
    const p = (await pay(sender, await xfer(sender, frozen))).body;
    const done = await confirm(sender, p);
    expect(done.body.status).toBe('FAILED');
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: p.paymentId } })).failureCode).toBe('ACCOUNT_RESTRICTED');
    expect(await bal(sender.accountId)).toBe(senderBefore);

    // the frozen customer cannot send either
    const out = await pay(frozen, await xfer(frozen, sender));
    expect({ status: out.status, code: out.body.code }).toEqual({ status: 422, code: 'ACCOUNT_FROZEN' });

    await setStatus(frozen, 'ACTIVE');
    const p2 = (await pay(sender, await xfer(sender, frozen))).body;
    expect((await confirm(sender, p2)).body.status).toBe('SUCCESS');
    const p3 = (await pay(frozen, await xfer(frozen, sender))).body;
    expect((await confirm(frozen, p3)).body.status).toBe('SUCCESS');
    expect((await call(ctx, frozen.id, 'GET', '/banking/overview')).body.customer.restriction).toBeNull();
  });

  it('the savings-interest job skips a total-frozen account and credits it after restore', async () => {
    const c = await newCustomer(ctx, 'Tfi');
    await ctx.prisma.account.update({ where: { id: c.accountId }, data: { openedAt: new Date(Date.now() - 200 * 86_400_000), lastAccruedOn: null } });
    await setStatus(c, 'TOTAL_FROZEN');
    const before = await bal(c.accountId);
    await ctx.app.get(InterestService).run({ accountId: c.accountId });
    expect(await bal(c.accountId)).toBe(before);
    expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).lastAccruedOn).toBeNull();
    await setStatus(c, 'ACTIVE');
    await ctx.app.get(InterestService).run({ accountId: c.accountId });
    expect(await bal(c.accountId)).toBeGreaterThan(before);
  });

  it('a maturing deposit is skipped while total-frozen (still ACTIVE) and matures after restore', async () => {
    const c = await newCustomer(ctx, 'Tfd');
    await fund(c.accountId, 20_000_000n);
    const created = await call(
      ctx,
      c.id,
      'POST',
      '/deposits',
      { fundingAccountId: c.accountId, product: 'REGULAR_FD', amountPaise: 10_000_000, tenureMonths: 12, tenureDays: 0 },
      { 'idempotency-key': key() },
    );
    expect(created.status).toBe(201);
    const opened = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/confirm`, { otp: created.body.devOtp }, { 'idempotency-key': key() });
    const depositId = opened.body.result.id as string;
    const jobs = ctx.app.get(DepositsJobs);
    const today = (jobs as unknown as { today(): number }).today();
    await ctx.prisma.deposit.update({
      where: { id: depositId },
      data: { openedOn: new Date(Date.UTC(2026, 0, 1)), lastAccruedOn: new Date(Date.UTC(2026, 0, 1)), maturityDate: dateOnly(istDate(ctx.app.get(SandboxClock).now())) },
    });
    await setStatus(c, 'TOTAL_FROZEN');
    await jobs.matureOne(depositId, today);
    expect((await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: depositId } })).status).toBe('ACTIVE');
    await setStatus(c, 'ACTIVE');
    await jobs.matureOne(depositId, today);
    expect((await ctx.prisma.deposit.findUniqueOrThrow({ where: { id: depositId } })).status).toBe('MATURED');
  });
});

describe('CLOSED', () => {
  it('the activated guard refuses a closed customer with 403 ACCOUNT_CLOSED and login does too', async () => {
    const c = await newCustomer(ctx, 'Clo');
    const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } });
    const funding = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.FUNDING);
    await ctx.app.get(LedgerService).post({
      type: JournalType.SAMPLE,
      description: 'zero',
      lines: [
        { accountId: c.accountId, amountPaise: -acct.balancePaise, narration: 'zero' },
        { accountId: funding, amountPaise: acct.balancePaise, narration: 'zero' },
      ],
    });
    await ctx.prisma.customer.update({ where: { id: c.id }, data: { passwordHash: createHash('sha256').update('Passw0rd!x').digest('hex') } });
    const login = await call(ctx, c.id, 'POST', '/auth/login', { customerIdOrMobile: c.id, password: 'Passw0rd!x' });
    expect(login.status).toBe(201); // open before closing
    await setStatus(c, 'CLOSED');

    const r = await call(ctx, c.id, 'GET', '/banking/overview');
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'ACCOUNT_CLOSED', message: 'This account is closed.' });
    const wrong = await call(ctx, c.id, 'POST', '/auth/login', { customerIdOrMobile: c.id, password: 'nope' });
    expect(wrong.status).toBe(401);
    const closed = await call(ctx, c.id, 'POST', '/auth/login', { customerIdOrMobile: c.id, password: 'Passw0rd!x' });
    expect(closed.status).toBe(403);
    expect(closed.body).toMatchObject({ code: 'ACCOUNT_CLOSED' });
  });
});
