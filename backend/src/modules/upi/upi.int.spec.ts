/**
 * Module 08 UPI — HTTP integration tests (ADR-0008; technical-design §7):
 * one per endpoint plus the flows. Real AppModule, real PostgreSQL, scheduler
 * disabled (jobs are called directly with an `asOf`, so the shared sandbox
 * clock is never moved). Everything is the simulated rail (ADR-0043).
 */
import { JournalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { adminCall, call, debitCard, key, newCustomer, TestCustomer, useIntApp } from '../../test-support/int-harness';
import { BankingBootstrapService, SYSTEM } from '../banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../banking/ledger/ledger.service';
import { PaymentsService } from '../banking/payments/payments.service';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { UpiSettlementService } from './upi-settlement.service';

jest.setTimeout(240_000);
const ctx = useIntApp();

const PIN = '482915';
const wrong = '111222';
const now = () => ctx.app.get(SandboxClock).now();
const later = (ms: number) => new Date(now().getTime() + ms);
const bal = async (id: string) => (await ctx.prisma.account.findUniqueOrThrow({ where: { id } })).balancePaise;
const jobs = () => ctx.app.get(UpiSettlementService);
const audits = (customerId: string, action: string) => ctx.prisma.auditLogEntry.findMany({ where: { customerId, action } });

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

/** Set a PIN through the real endpoints; `cooled` moves setAt back 25 h so the ₹5,000 cooling cap is over (fixture). */
async function setPin(c: TestCustomer, opts: { pin?: string; accountId?: string; cooled?: boolean } = {}) {
  const accountId = opts.accountId ?? c.accountId;
  const card = await debitCard(ctx, c.id, accountId);
  const start = await call(ctx, c.id, 'POST', '/upi/pin/start', { accountId, cardLast4: card.panLast4, expiryMonth: card.expiryMonth, expiryYear: card.expiryYear });
  expect(start.status).toBe(200);
  const set = await call(ctx, c.id, 'POST', '/upi/pin', { challengeId: start.body.challengeId, otp: start.body.devOtp, pin: opts.pin ?? PIN });
  expect(set.status).toBe(200);
  if (opts.cooled !== false) await ctx.prisma.upiPin.update({ where: { accountId }, data: { setAt: new Date(now().getTime() - 25 * 3_600_000) } });
  return set.body;
}

async function payer(name: string) {
  const c = await newCustomer(ctx, name);
  await setPin(c);
  return c;
}

const pay = (c: TestCustomer, payee: string, amountPaise: number, k = key(), extra: Record<string, unknown> = {}) =>
  call(ctx, c.id, 'POST', '/upi/payments', { fromAccountId: c.accountId, payee, amountPaise, source: 'MANUAL', ...extra }, { 'idempotency-key': k });
const authorize = (c: TestCustomer, paymentId: string, pin = PIN, k = key()) =>
  call(ctx, c.id, 'POST', `/upi/payments/${paymentId}/authorize`, { pin }, { 'idempotency-key': k });

async function payAndAuthorize(c: TestCustomer, payee: string, amountPaise: number) {
  const created = await pay(c, payee, amountPaise);
  expect(created.status).toBe(201);
  const r = await authorize(c, created.body.paymentId);
  expect(r.status).toBe(200);
  return r.body;
}

const mobileOf = async (c: TestCustomer) => (await ctx.prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).mobile;

// ------------------------------------------------------------------ handles

describe('GET /upi/handles — activation creates both handles', () => {
  it('name handle (primary) and <mobile>@nxbk, both on the primary savings account', async () => {
    const c = await newCustomer(ctx, 'Hana');
    const r = await call(ctx, c.id, 'GET', '/upi/handles');
    expect(r.status).toBe(200);
    expect(r.body).toEqual([
      { handle: c.upiId, kind: 'NAME', isPrimary: true, accountId: c.accountId, accountLabel: `Savings ${c.accountNumber.slice(-4)}`, accountType: 'Savings', accountNumberMasked: `••${c.accountNumber.slice(-4)}` },
      { handle: `${await mobileOf(c)}@nxbk`, kind: 'MOBILE', isPrimary: false, accountId: c.accountId, accountLabel: `Savings ${c.accountNumber.slice(-4)}`, accountType: 'Savings', accountNumberMasked: `••${c.accountNumber.slice(-4)}` },
    ]);
  });

  it('a non-activated customer gets 403 on every /upi route', async () => {
    const tag = randomUUID().slice(0, 8);
    const c = await ctx.prisma.customer.create({
      data: { authIdentityId: `it-${tag}`, email: `it-${tag}@test.nexus.local`, mobile: `8${String(Date.now()).slice(-9)}`, firstName: 'Nact', lastName: 'Upi' },
    });
    for (const [m, p] of [['GET', '/upi/handles'], ['GET', '/upi/resolve?q=a@nxbk'], ['GET', '/upi/pin/status'], ['GET', '/upi/limits'], ['GET', '/upi/payments']] as const) {
      const res = await call(ctx, c.id, m, p);
      expect({ p, status: res.status, code: res.body?.code }).toEqual({ p, status: 403, code: 'NOT_ACTIVATED' });
    }
  });
});

describe('PATCH /upi/handles/:handle', () => {
  it('points a handle at another own active account (audited); another customer’s handle → 404', async () => {
    const c = await newCustomer(ctx, 'Hpat');
    const other = await newCustomer(ctx, 'Hoth');
    const opened = await call(ctx, c.id, 'POST', '/banking/accounts', { type: 'CURRENT' }, { 'idempotency-key': key() });
    expect(opened.status).toBe(201);
    const current = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: c.id, type: 'CURRENT' } });
    const mobileHandle = `${await mobileOf(c)}@nxbk`;
    const r = await call(ctx, c.id, 'PATCH', `/upi/handles/${encodeURIComponent(mobileHandle)}`, { accountId: current.id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ handle: mobileHandle, accountId: current.id, accountLabel: `Current ${current.accountNumber.slice(-4)}`, accountType: 'Current', accountNumberMasked: `••${current.accountNumber.slice(-4)}` });
    expect(await audits(c.id, 'UPI_HANDLE_RELINKED')).toHaveLength(1);
    // the payer is credited on the newly linked account
    const p = await payer('Hpay');
    const before = await bal(current.id);
    expect((await payAndAuthorize(p, mobileHandle, 1_500)).status).toBe('SUCCESS');
    expect(await bal(current.id)).toBe(before + 1_500n);

    expect((await call(ctx, other.id, 'PATCH', `/upi/handles/${encodeURIComponent(mobileHandle)}`, { accountId: other.accountId })).status).toBe(404);
    expect((await call(ctx, c.id, 'PATCH', `/upi/handles/${encodeURIComponent(mobileHandle)}`, { accountId: other.accountId })).status).toBe(404);
  });
});

describe('GET /upi/resolve', () => {
  let me: TestCustomer;
  let them: TestCustomer;
  beforeAll(async () => {
    me = await newCustomer(ctx, 'Rme');
    them = await newCustomer(ctx, 'Rthem');
  });
  const resolve = (q: string) => call(ctx, me.id, 'GET', `/upi/resolve?q=${encodeURIComponent(q)}`);

  it('a NEXUS handle → verified name, not a merchant, not flagged', async () => {
    const t = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: them.id } });
    const r = await resolve(them.upiId.toUpperCase());
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ handle: them.upiId, name: `${t.firstName} ${t.lastName}`, verified: true, flagged: false });
  });

  it('a 10-digit mobile number → that customer’s mobile handle', async () => {
    const r = await resolve(await mobileOf(them));
    expect(r.status).toBe(200);
    expect(r.body.handle).toBe(`${await mobileOf(them)}@nxbk`);
  });

  it('merchants carry their category; external handles are simulated payees; flagged handles are marked', async () => {
    expect((await resolve('bigbasket@nxbk')).body).toEqual({ handle: 'bigbasket@nxbk', name: 'BigBasket', verified: true, merchant: { category: 'Groceries' }, flagged: false });
    expect((await resolve('chaico@nxbk')).body).toMatchObject({ name: 'Chai Co.', merchant: { category: 'Food' } });
    expect((await resolve('sharmaprinters@nxbk')).body).toMatchObject({ name: 'Sharma Printers and Stationers', merchant: { category: 'Shopping' } });
    expect((await resolve('shop.test@okaxis')).body).toEqual({ handle: 'shop.test@okaxis', name: 'Shop Test', verified: true, flagged: false });
    expect((await resolve('cashback.offer@okaxis')).body).toMatchObject({ flagged: true });
  });

  it('unknown @nxbk handle / unlinked mobile / malformed → 422 with stable codes', async () => {
    expect((await resolve(`nobody${randomUUID().slice(0, 6)}@nxbk`)).body).toMatchObject({ code: 'UPI_HANDLE_NOT_FOUND' });
    expect((await resolve('6000000000')).body).toMatchObject({ code: 'UPI_MOBILE_NOT_LINKED' });
    const bad = await resolve('not a handle');
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('UPI_HANDLE_NOT_FOUND');
  });

  it('a handle whose account is closed can’t receive', async () => {
    const closed = await newCustomer(ctx, 'Rclo');
    await ctx.prisma.account.update({ where: { id: closed.accountId }, data: { status: 'CLOSED' } });
    expect((await resolve(closed.upiId)).body).toMatchObject({ code: 'UPI_HANDLE_NOT_FOUND', message: expect.stringContaining('can’t receive') });
  });
});

// ---------------------------------------------------------------------- PIN

describe('UPI PIN: GET /upi/pin/status, POST /upi/pin/start, POST /upi/pin', () => {
  it('NOT_SET → card check → OTP → ACTIVE with cooling; stored only as a salted hash; audited', async () => {
    const c = await newCustomer(ctx, 'Pin');
    const s0 = await call(ctx, c.id, 'GET', '/upi/pin/status');
    expect(s0.status).toBe(200);
    expect(s0.body).toEqual([{ accountId: c.accountId, accountType: 'Savings', accountNumberMasked: `••${c.accountNumber.slice(-4)}`, state: 'NOT_SET' }]);

    const card = await debitCard(ctx, c.id, c.accountId);
    const mismatch = await call(ctx, c.id, 'POST', '/upi/pin/start', { accountId: c.accountId, cardLast4: card.panLast4 === '0000' ? '1111' : '0000', expiryMonth: card.expiryMonth, expiryYear: card.expiryYear });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.code).toBe('UPI_CARD_MISMATCH');

    const start = await call(ctx, c.id, 'POST', '/upi/pin/start', { accountId: c.accountId, cardLast4: card.panLast4, expiryMonth: card.expiryMonth, expiryYear: card.expiryYear });
    expect(start.status).toBe(200);
    expect(start.body).toEqual({ challengeId: expect.stringContaining(c.accountId), otpExpiresAt: expect.any(String), devOtp: expect.stringMatching(/^\d{6}$/) });

    const weak = await call(ctx, c.id, 'POST', '/upi/pin', { challengeId: start.body.challengeId, otp: start.body.devOtp, pin: '123456' });
    expect(weak.status).toBe(422);
    expect(weak.body.code).toBe('UPI_PIN_WEAK');
    const badOtp = await call(ctx, c.id, 'POST', '/upi/pin', { challengeId: start.body.challengeId, otp: start.body.devOtp === '000000' ? '111111' : '000000', pin: PIN });
    expect(badOtp.body).toMatchObject({ code: 'OTP_INVALID', attemptsLeft: 2, details: { attemptsLeft: 2 } });

    const set = await call(ctx, c.id, 'POST', '/upi/pin', { challengeId: start.body.challengeId, otp: start.body.devOtp, pin: PIN });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({ accountId: c.accountId, state: 'ACTIVE', coolingUntil: expect.any(String) });
    expect(JSON.stringify(set.body)).not.toContain(PIN);

    const row = await ctx.prisma.upiPin.findUniqueOrThrow({ where: { accountId: c.accountId } });
    expect(row.pinHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.pinHash).not.toContain(PIN);
    const s1 = await call(ctx, c.id, 'GET', '/upi/pin/status');
    expect(s1.body).toEqual([{ accountId: c.accountId, accountType: 'Savings', accountNumberMasked: `••${c.accountNumber.slice(-4)}`, state: 'ACTIVE', coolingUntil: expect.any(String) }]);
    const a = await audits(c.id, 'UPI_PIN_SET');
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a)).not.toContain(PIN);

    // another customer can't use this challenge
    const other = await newCustomer(ctx, 'Pinx');
    expect((await call(ctx, other.id, 'POST', '/upi/pin', { challengeId: start.body.challengeId, otp: start.body.devOtp, pin: PIN })).status).toBe(404);
  });
});

// ----------------------------------------------------------------- payments

describe('POST /upi/payments + /authorize — NEXUS → NEXUS', () => {
  it('payer −X, payee +X, one balanced journal entry, audit row in place, both notified', async () => {
    const a = await payer('Npay');
    const b = await newCustomer(ctx, 'Nrec');
    const [aBefore, bBefore] = [await bal(a.accountId), await bal(b.accountId)];

    const created = await pay(a, b.upiId, 12_345, key(), { note: 'Dinner' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ paymentId: expect.any(String), status: 'AWAITING_PIN', payeeName: expect.stringContaining('Nrec'), pinExpiresAt: expect.any(String), expiresInSeconds: expect.any(Number) });
    expect(await bal(a.accountId)).toBe(aBefore); // nothing moves before the PIN

    const r = await authorize(a, created.body.paymentId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      paymentId: created.body.paymentId,
      status: 'SUCCESS',
      upiRef: expect.stringMatching(/^\d{12}$/),
      amountPaise: 12_345,
      payerHandle: a.upiId,
      payeeHandle: b.upiId,
      note: 'Dinner',
      failureCode: null,
      completedAt: expect.any(String),
    });
    expect(await bal(a.accountId)).toBe(aBefore - 12_345n);
    expect(await bal(b.accountId)).toBe(bBefore + 12_345n);

    const p = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: created.body.paymentId } });
    const postings = await ctx.prisma.ledgerPosting.findMany({ where: { journalEntryId: p.journalEntryId! } });
    expect(postings).toHaveLength(2);
    expect(postings.reduce((s, l) => s + l.amountPaise, 0n)).toBe(0n);
    expect(new Set(postings.map((l) => l.accountId))).toEqual(new Set([a.accountId, b.accountId]));
    expect((await ctx.prisma.journalEntry.findUniqueOrThrow({ where: { id: p.journalEntryId! } })).type).toBe('UPI');

    const executed = await ctx.prisma.auditLogEntry.findMany({ where: { customerId: a.id, action: 'PAYMENT_EXECUTED' } });
    expect(executed.filter((e) => (e.metadata as { paymentId: string }).paymentId === p.id)).toHaveLength(1);
    expect(await ctx.prisma.notification.count({ where: { customerId: a.id, kind: 'PAYMENT', title: { startsWith: 'Money sent' } } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { customerId: b.id, kind: 'PAYMENT_RECEIVED' } })).toBe(1);
  });

  it('pay by mobile number credits that customer', async () => {
    const a = await payer('Mpay');
    const b = await newCustomer(ctx, 'Mrec');
    const before = await bal(b.accountId);
    const r = await payAndAuthorize(a, await mobileOf(b), 2_000);
    expect(r).toMatchObject({ status: 'SUCCESS', payeeHandle: `${await mobileOf(b)}@nxbk` });
    expect(await bal(b.accountId)).toBe(before + 2_000n);
  });

  it('pay a merchant: the EXTERNAL system account is credited, SUCCESS straight away', async () => {
    const a = await payer('Merc');
    const before = await bal(a.accountId);
    const r = await payAndAuthorize(a, 'bigbasket@nxbk', 45_600);
    expect(r).toMatchObject({ status: 'SUCCESS', payeeName: 'BigBasket' });
    expect(await bal(a.accountId)).toBe(before - 45_600n);
    const p = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
    expect(p.category).toBe('Groceries');
    const external = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.EXTERNAL);
    const credit = await ctx.prisma.ledgerPosting.findFirstOrThrow({ where: { journalEntryId: p.journalEntryId!, amountPaise: { gt: 0n } } });
    expect(credit.accountId).toBe(external);
  });

  it('create-time refusals: PIN not set, own account, per-payment cap, cooling, funds, daily UPI cap', async () => {
    const noPin = await newCustomer(ctx, 'Npin');
    expect((await pay(noPin, 'bigbasket@nxbk', 100)).body).toMatchObject({ code: 'UPI_PIN_NOT_SET' });

    const a = await payer('Rule');
    expect((await pay(a, a.upiId, 100)).body).toMatchObject({ code: 'SAME_ACCOUNT' });
    expect((await pay(a, 'bigbasket@nxbk', 1_00_000_01)).body).toMatchObject({ code: 'UPI_LIMIT_PER_PAYMENT' });
    const poor = await payer('Poor');
    await fund(poor.accountId, -((await bal(poor.accountId)) - 1_000n)); // leave ₹10
    expect((await pay(poor, 'bigbasket@nxbk', 1_001)).body).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });

    const fresh = await newCustomer(ctx, 'Cool');
    await setPin(fresh, { cooled: false });
    const lim = await call(ctx, fresh.id, 'GET', '/upi/limits');
    expect(lim.body).toMatchObject({ coolingCapPaise: 500_000, coolingUsedPaise: 0 });
    expect((await pay(fresh, 'bigbasket@nxbk', 500_001)).body).toMatchObject({ code: 'UPI_COOLING_LIMIT' });
    expect((await payAndAuthorize(fresh, 'bigbasket@nxbk', 400_000)).status).toBe('SUCCESS');
    expect((await pay(fresh, 'bigbasket@nxbk', 100_001)).body).toMatchObject({ code: 'UPI_COOLING_LIMIT' });

    const rich = await payer('Rich');
    await fund(rich.accountId, 50_000_000n);
    expect((await payAndAuthorize(rich, 'bigbasket@nxbk', 1_00_000_00)).status).toBe('SUCCESS');
    expect((await pay(rich, 'bigbasket@nxbk', 100)).body).toMatchObject({ code: 'UPI_LIMIT_DAILY' });
  });

  it('a DEBIT_FROZEN payer is refused at create', async () => {
    const a = await payer('Ufrz');
    const r = await adminCall(ctx, 'adm-priya-menon', 'POST', `/admin/customers/${a.id}/status`, { toStatus: 'DEBIT_FROZEN', reason: 'UPI test' }, { 'idempotency-key': key() });
    expect(r.status).toBe(200);
    expect((await pay(a, 'bigbasket@nxbk', 100)).body).toMatchObject({ code: 'DEBIT_FROZEN' });
  });
});

describe('Wrong PIN ×3 → locked → payment FAILED, nothing posted', () => {
  it('2 attempts left, 1 left, then FAILED UPI_PIN_LOCKED; new payments refused; reset unlocks', async () => {
    const a = await payer('Wpin');
    const before = await bal(a.accountId);
    const created = await pay(a, 'chaico@nxbk', 5_000);
    for (const left of [2, 1]) {
      const r = await authorize(a, created.body.paymentId, wrong);
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'UPI_PIN_INVALID', attemptsLeft: left, details: { attemptsLeft: left } });
    }
    const third = await authorize(a, created.body.paymentId, wrong);
    expect(third.status).toBe(200);
    expect(third.body).toMatchObject({ status: 'FAILED', failureCode: 'UPI_PIN_LOCKED' });
    const p = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: created.body.paymentId } });
    expect(p.journalEntryId).toBeNull();
    expect(await bal(a.accountId)).toBe(before);
    expect(await audits(a.id, 'UPI_PIN_LOCKED')).toHaveLength(1);
    expect((await audits(a.id, 'PAYMENT_FAILED')).filter((e) => e.reason === 'UPI_PIN_LOCKED')).toHaveLength(1);

    const next = await pay(a, 'chaico@nxbk', 5_000);
    expect(next.body).toMatchObject({ code: 'UPI_PIN_LOCKED', lockedUntil: expect.any(String), details: { lockedUntil: expect.any(String) } });
    expect((await call(ctx, a.id, 'GET', '/upi/pin/status')).body[0]).toMatchObject({ state: 'LOCKED' });

    await setPin(a, { pin: '730194' });
    expect(await audits(a.id, 'UPI_PIN_RESET')).toHaveLength(1);
    const ok = await pay(a, 'chaico@nxbk', 5_000);
    expect((await authorize(a, ok.body.paymentId, '730194')).body.status).toBe('SUCCESS');
  });
});

describe('Simulated outcomes (ADR-0044 §5) and the upi.settle job', () => {
  it('.11 → PROCESSING (money moved) → SUCCESS after 1 min', async () => {
    const a = await payer('Sim1');
    const b = await newCustomer(ctx, 'Sim1r');
    const [aB, bB] = [await bal(a.accountId), await bal(b.accountId)];
    const r = await payAndAuthorize(a, b.upiId, 10_011);
    expect(r).toMatchObject({ status: 'PROCESSING', completedAt: null });
    expect(await bal(a.accountId)).toBe(aB - 10_011n);
    expect(await bal(b.accountId)).toBe(bB + 10_011n);

    await jobs().settle(now()); // too early: still PROCESSING
    expect((await call(ctx, a.id, 'GET', `/upi/payments/${r.paymentId}`)).body.status).toBe('PROCESSING');
    // Module 02's settle (createdAt + 1 min) must leave simulated UPI alone
    await ctx.prisma.payment.update({ where: { id: r.paymentId }, data: { createdAt: new Date(now().getTime() - 5 * 60_000) } });
    await ctx.app.get(PaymentsService).settleProcessing();
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } })).status).toBe('PROCESSING');

    await jobs().settle(later(2 * 60_000));
    const g = await call(ctx, a.id, 'GET', `/upi/payments/${r.paymentId}`);
    expect(g.body).toMatchObject({ status: 'SUCCESS', completedAt: expect.any(String) });
    expect(await audits(a.id, 'UPI_PAYMENT_SETTLED')).toHaveLength(1);
  });

  it('.12 → PROCESSING → REVERSED: both balances restored, two entries (original + mirror)', async () => {
    const a = await payer('Sim2');
    const b = await newCustomer(ctx, 'Sim2r');
    const [aB, bB] = [await bal(a.accountId), await bal(b.accountId)];
    const r = await payAndAuthorize(a, b.upiId, 20_012);
    expect(r.status).toBe('PROCESSING');
    expect(await bal(b.accountId)).toBe(bB + 20_012n);

    await jobs().settle(later(2 * 60_000));
    const p = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
    expect(p.status).toBe('REVERSED');
    expect(p.reversalJournalEntryId).toEqual(expect.any(String));
    expect(await bal(a.accountId)).toBe(aB);
    expect(await bal(b.accountId)).toBe(bB);
    const mirror = await ctx.prisma.ledgerPosting.findMany({ where: { journalEntryId: p.reversalJournalEntryId! } });
    expect(mirror.reduce((s, l) => s + l.amountPaise, 0n)).toBe(0n);
    expect(mirror.find((l) => l.accountId === a.accountId)!.amountPaise).toBe(20_012n);
    expect(mirror.find((l) => l.accountId === b.accountId)!.amountPaise).toBe(-20_012n);
    expect((await ctx.prisma.journalEntry.findUniqueOrThrow({ where: { id: p.reversalJournalEntryId! } })).type).toBe('REVERSAL');
    expect(await audits(a.id, 'UPI_PAYMENT_REVERSED')).toHaveLength(1);
    expect(await ctx.prisma.notification.count({ where: { customerId: a.id, kind: 'UPI_REVERSED' } })).toBe(1);
    // a second run does nothing
    await jobs().settle(later(3 * 60_000));
    expect(await ctx.prisma.journalEntry.count({ where: { id: { in: [p.journalEntryId!, p.reversalJournalEntryId!] } } })).toBe(2);
    expect(await bal(a.accountId)).toBe(aB);
  });

  it('.13 → FAILED UPI_REMOTE_DECLINED, nothing posted', async () => {
    const a = await payer('Sim3');
    const before = await bal(a.accountId);
    const r = await payAndAuthorize(a, 'chaico@nxbk', 30_013);
    expect(r).toMatchObject({ status: 'FAILED', failureCode: 'UPI_REMOTE_DECLINED' });
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } })).journalEntryId).toBeNull();
    expect(await bal(a.accountId)).toBe(before);
  });

  it('UPI_SIMULATION=off: magic amounts behave normally', async () => {
    const a = await payer('Simoff');
    process.env.UPI_SIMULATION = 'off';
    try {
      expect((await payAndAuthorize(a, 'chaico@nxbk', 30_013)).status).toBe('SUCCESS');
    } finally {
      delete process.env.UPI_SIMULATION;
    }
  });
});

describe('Idempotency and concurrency', () => {
  it('create replay with the same key → same payment, one row', async () => {
    const a = await payer('Idc');
    const k = key();
    const one = await pay(a, 'chaico@nxbk', 1_000, k);
    const two = await pay(a, 'chaico@nxbk', 1_000, k);
    expect(two.body.paymentId).toBe(one.body.paymentId);
    expect(await ctx.prisma.payment.count({ where: { customerId: a.id, idempotencyKey: k } })).toBe(1);
    expect((await call(ctx, a.id, 'POST', '/upi/payments', { fromAccountId: a.accountId, payee: 'chaico@nxbk', amountPaise: 1, source: 'MANUAL' })).status).toBe(400);
  });

  it('authorise replay with the same key → identical receipt, money moved once', async () => {
    const a = await payer('Ida');
    const b = await newCustomer(ctx, 'Idb');
    const created = await pay(a, b.upiId, 7_777);
    const k = key();
    const first = await authorize(a, created.body.paymentId, PIN, k);
    const again = await authorize(a, created.body.paymentId, wrong, k);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await ctx.prisma.ledgerPosting.count({ where: { accountId: b.accountId, amountPaise: 7_777n } })).toBe(1);
  });

  it('double authorise from two clients at once → one execution, both see the same receipt', async () => {
    const a = await payer('Dbl');
    const b = await newCustomer(ctx, 'Dblr');
    const before = await bal(b.accountId);
    const created = await pay(a, b.upiId, 3_333);
    const [x, y] = await Promise.all([authorize(a, created.body.paymentId), authorize(a, created.body.paymentId)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(x.body.status).toBe('SUCCESS');
    expect(y.body.status).toBe('SUCCESS');
    expect(await bal(b.accountId)).toBe(before + 3_333n);
    const executed = (await audits(a.id, 'PAYMENT_EXECUTED')).filter((e) => (e.metadata as { paymentId: string }).paymentId === created.body.paymentId);
    expect(executed).toHaveLength(1);
  });
});

describe('POST /upi/payments/:id/cancel, expiry, GET /upi/payments(/:id), GET /upi/limits', () => {
  it('cancel → CANCELLED (audited); authorising afterwards moves nothing', async () => {
    const a = await payer('Can');
    const before = await bal(a.accountId);
    const created = await pay(a, 'chaico@nxbk', 2_500);
    const c = await call(ctx, a.id, 'POST', `/upi/payments/${created.body.paymentId}/cancel`);
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('CANCELLED');
    expect((await authorize(a, created.body.paymentId)).body.status).toBe('CANCELLED');
    expect(await bal(a.accountId)).toBe(before);
    expect(await audits(a.id, 'UPI_PAYMENT_CANCELLED')).toHaveLength(1);
  });

  it('PIN prompt past 5 min → UPI_PIN_EXPIRED at authorise; upi.expirePins expires the rest', async () => {
    const a = await payer('Exp');
    const one = await pay(a, 'chaico@nxbk', 2_000);
    await ctx.prisma.payment.update({ where: { id: one.body.paymentId }, data: { pinExpiresAt: new Date(now().getTime() - 1_000) } });
    const r = await authorize(a, one.body.paymentId);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('UPI_PIN_EXPIRED');
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: one.body.paymentId } })).status).toBe('EXPIRED');

    const two = await pay(a, 'chaico@nxbk', 2_000);
    await jobs().expirePins(later(6 * 60_000));
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: two.body.paymentId } })).status).toBe('EXPIRED');
    expect(await audits(a.id, 'UPI_PAYMENT_EXPIRED')).toHaveLength(2);
  });

  it('GET one (own only), history and today’s usage', async () => {
    const a = await payer('Hist');
    const other = await newCustomer(ctx, 'Histo');
    const r = await payAndAuthorize(a, 'chaico@nxbk', 4_200);
    expect((await call(ctx, a.id, 'GET', `/upi/payments/${r.paymentId}`)).body).toEqual(r);
    expect((await call(ctx, other.id, 'GET', `/upi/payments/${r.paymentId}`)).status).toBe(404);
    expect((await call(ctx, other.id, 'POST', `/upi/payments/${r.paymentId}/cancel`)).status).toBe(404);
    expect((await authorize(other, r.paymentId)).status).toBe(404);
    await pay(a, 'chaico@nxbk', 1_000); // AWAITING_PIN: not history yet
    const h = await call(ctx, a.id, 'GET', '/upi/payments?page=1');
    expect(h.body).toMatchObject({ total: 1, page: 1, items: [{ paymentId: r.paymentId, status: 'SUCCESS', direction: 'SENT' }] });
    const lim = await call(ctx, a.id, 'GET', '/upi/limits');
    expect(lim.body).toEqual({ perPaymentPaise: 1_00_000_00, dailyPaise: 1_00_000_00, usedTodayPaise: 4_200 });
    // Module 02 history shows the UPI payment too (BR §3.7), not the AWAITING_PIN one
    const m2 = await call(ctx, a.id, 'GET', '/banking/payments');
    expect(m2.body.items.map((i: { paymentId: string }) => i.paymentId)).toEqual([r.paymentId]);
  });
});

describe('GET /upi/payments — sent and received, direction filter', () => {
  it('the payee sees the credit as RECEIVED; ?direction= filters; the payer still sees SENT', async () => {
    const a = await payer('Hsnd');
    const b = await payer('Hrcv');
    const toB = await payAndAuthorize(a, b.upiId, 3_100);
    const bOut = await payAndAuthorize(b, 'chaico@nxbk', 1_500);

    const all = await call(ctx, b.id, 'GET', '/upi/payments');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    expect(all.body.items.map((i: { paymentId: string; direction: string }) => [i.paymentId, i.direction])).toEqual([
      [bOut.paymentId, 'SENT'],
      [toB.paymentId, 'RECEIVED'],
    ]);
    const rcv = await call(ctx, b.id, 'GET', '/upi/payments?direction=RECEIVED');
    expect(rcv.body).toMatchObject({ total: 1, items: [{ paymentId: toB.paymentId, direction: 'RECEIVED', amountPaise: 3_100, status: 'SUCCESS' }] });
    const sent = await call(ctx, b.id, 'GET', '/upi/payments?direction=sent');
    expect(sent.body).toMatchObject({ total: 1, items: [{ paymentId: bOut.paymentId, direction: 'SENT' }] });
    expect((await call(ctx, b.id, 'GET', '/upi/payments?direction=sideways')).status).toBe(400);
    // the payee can open the receipt of a payment made to them
    expect((await call(ctx, b.id, 'GET', `/upi/payments/${toB.paymentId}`)).body).toMatchObject({ paymentId: toB.paymentId, direction: 'RECEIVED' });

    expect((await call(ctx, a.id, 'GET', '/upi/payments')).body).toMatchObject({ total: 1, items: [{ paymentId: toB.paymentId, direction: 'SENT' }] });
  });

  it('carries counterpartyName/Handle: the payer for RECEIVED, the payee for SENT (list, receipt, authorize)', async () => {
    const a = await payer('Cpsnd');
    const b = await payer('Cprcv');
    const aRow = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: a.id } });
    const bRow = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: b.id } });
    const aFull = `${aRow.firstName} ${aRow.lastName}`;
    const bFull = `${bRow.firstName} ${bRow.lastName}`;
    const toB = await payAndAuthorize(a, b.upiId, 2_200);
    // authorize response (sender side)
    expect(toB).toMatchObject({ direction: 'SENT', counterpartyName: bFull, counterpartyHandle: b.upiId });

    const rcv = await call(ctx, b.id, 'GET', '/upi/payments?direction=RECEIVED');
    expect(rcv.body.items[0]).toMatchObject({ direction: 'RECEIVED', counterpartyName: aFull, counterpartyHandle: a.upiId, payeeName: bFull });
    const rcvReceipt = await call(ctx, b.id, 'GET', `/upi/payments/${toB.paymentId}`);
    expect(rcvReceipt.body).toMatchObject({ direction: 'RECEIVED', counterpartyName: aFull, counterpartyHandle: a.upiId });

    const sent = await call(ctx, a.id, 'GET', '/upi/payments');
    expect(sent.body.items[0]).toMatchObject({ direction: 'SENT', counterpartyName: bFull, counterpartyHandle: b.upiId });
    expect((await call(ctx, a.id, 'GET', `/upi/payments/${toB.paymentId}`)).body).toMatchObject({ counterpartyName: bFull, counterpartyHandle: b.upiId });
  });
});

// ------------------------------------------------------------------ collect

describe('expiresInSeconds is on the sandbox clock', () => {
  it('~300 for a new payment and ~86400 for a new collect even with a non-zero clock offset', async () => {
    const clock = ctx.app.get(SandboxClock);
    await clock.advance(144 * 86_400_000);
    try {
      const a = await payer('Esec');
      const pr = await pay(a, 'chaico@nxbk', 2_000);
      expect(pr.body.expiresInSeconds).toBeGreaterThan(290);
      expect(pr.body.expiresInSeconds).toBeLessThanOrEqual(300);
      const b = await payer('Esec2');
      const c = await call(ctx, a.id, 'POST', '/upi/collect', { payer: await mobileOf(b), amountPaise: 1_000 }, { 'idempotency-key': key() });
      expect(c.body.expiresInSeconds).toBeGreaterThan(86_300);
      expect(c.body.expiresInSeconds).toBeLessThanOrEqual(86_400);
    } finally {
      await clock.advance(-144 * 86_400_000);
    }
  });
});

describe('Collect requests', () => {
  const collect = (c: TestCustomer, body: Record<string, unknown>, k = key()) => call(ctx, c.id, 'POST', '/upi/collect', body, { 'idempotency-key': k });

  it('create → incoming (new requester warned) → approve → authorise → APPROVED; approve again returns the same payment', async () => {
    const req = await newCustomer(ctx, 'Creq');
    const pyr = await payer('Cpay');
    const [rB, pB] = [await bal(req.accountId), await bal(pyr.accountId)];
    const k = key();
    const created = await collect(req, { payer: await mobileOf(pyr), amountPaise: 15_000, note: 'Movie tickets' }, k);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'PENDING', requesterHandle: req.upiId, payerHandle: `${await mobileOf(pyr)}@nxbk`, amountPaise: 15_000 });
    expect((await collect(req, { payer: await mobileOf(pyr), amountPaise: 15_000 }, k)).body.id).toBe(created.body.id);
    expect(await audits(req.id, 'UPI_COLLECT_CREATED')).toHaveLength(1);
    expect(await ctx.prisma.notification.count({ where: { customerId: pyr.id, kind: 'UPI_COLLECT_REQUEST' } })).toBe(1);

    const incoming = await call(ctx, pyr.id, 'GET', '/upi/collect?role=incoming');
    expect(incoming.body).toEqual([expect.objectContaining({ id: created.body.id, requesterFlagged: false, requesterNew: true, status: 'PENDING' })]);
    expect((await call(ctx, req.id, 'GET', '/upi/collect?role=outgoing')).body[0].id).toBe(created.body.id);
    expect((await call(ctx, req.id, 'GET', '/upi/collect')).status).toBe(400);

    expect((await call(ctx, req.id, 'POST', `/upi/collect/${created.body.id}/approve`, { fromAccountId: req.accountId }, { 'idempotency-key': key() })).status).toBe(404);
    const appr = await call(ctx, pyr.id, 'POST', `/upi/collect/${created.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect(appr.status).toBe(200);
    expect(appr.body).toMatchObject({ status: 'AWAITING_PIN', pinExpiresAt: expect.any(String) });
    const r = await authorize(pyr, appr.body.paymentId);
    expect(r.body).toMatchObject({ status: 'SUCCESS', source: 'COLLECT', payeeHandle: req.upiId });

    const row = await ctx.prisma.upiCollectRequest.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row).toMatchObject({ status: 'APPROVED', paymentId: appr.body.paymentId });
    expect(await audits(pyr.id, 'UPI_COLLECT_APPROVED')).toHaveLength(1);
    expect(await bal(req.accountId)).toBe(rB + 15_000n);
    expect(await bal(pyr.accountId)).toBe(pB - 15_000n);

    const again = await call(ctx, pyr.id, 'POST', `/upi/collect/${created.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect(again.body.paymentId).toBe(appr.body.paymentId);
    expect((await call(ctx, pyr.id, 'POST', `/upi/collect/${created.body.id}/decline`)).body.code).toBe('COLLECT_NOT_PENDING');
  });

  it('a failed approval payment (.13) leaves the request PENDING for another try', async () => {
    const req = await newCustomer(ctx, 'Cfreq');
    const pyr = await payer('Cfpay');
    const created = await collect(req, { payer: pyr.upiId, amountPaise: 5_013 });
    const appr = await call(ctx, pyr.id, 'POST', `/upi/collect/${created.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect((await authorize(pyr, appr.body.paymentId)).body.status).toBe('FAILED');
    expect((await ctx.prisma.upiCollectRequest.findUniqueOrThrow({ where: { id: created.body.id } })).status).toBe('PENDING');
    const retry = await call(ctx, pyr.id, 'POST', `/upi/collect/${created.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect(retry.body.paymentId).not.toBe(appr.body.paymentId);
    expect(retry.body.status).toBe('AWAITING_PIN');
  });

  it('decline (payer) and cancel (requester) are audited; the other side can’t do them', async () => {
    const req = await newCustomer(ctx, 'Cdreq');
    const pyr = await newCustomer(ctx, 'Cdpay');
    const one = await collect(req, { payer: pyr.upiId, amountPaise: 1_000 });
    expect((await call(ctx, req.id, 'POST', `/upi/collect/${one.body.id}/decline`)).status).toBe(404);
    const d = await call(ctx, pyr.id, 'POST', `/upi/collect/${one.body.id}/decline`);
    expect(d.status).toBe(200);
    expect(d.body.status).toBe('DECLINED');
    expect(await audits(pyr.id, 'UPI_COLLECT_DECLINED')).toHaveLength(1);

    const two = await collect(req, { payer: pyr.upiId, amountPaise: 1_000 });
    expect((await call(ctx, pyr.id, 'POST', `/upi/collect/${two.body.id}/cancel`)).status).toBe(404);
    const c = await call(ctx, req.id, 'POST', `/upi/collect/${two.body.id}/cancel`);
    expect(c.body.status).toBe('CANCELLED');
    expect(await audits(req.id, 'UPI_COLLECT_CANCELLED')).toHaveLength(1);
    const late = await call(ctx, pyr.id, 'POST', `/upi/collect/${two.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect(late.status).toBe(422);
    expect(late.body.code).toBe('COLLECT_NOT_PENDING');
  });

  it('upi.expireCollects expires after 24 h; approving afterwards is refused', async () => {
    const req = await newCustomer(ctx, 'Cereq');
    const pyr = await payer('Cepay');
    const r = await collect(req, { payer: pyr.upiId, amountPaise: 1_000 });
    await jobs().expireCollects(later(25 * 3_600_000));
    expect((await ctx.prisma.upiCollectRequest.findUniqueOrThrow({ where: { id: r.body.id } })).status).toBe('EXPIRED');
    expect(await audits(pyr.id, 'UPI_COLLECT_EXPIRED')).toHaveLength(1);
    const late = await call(ctx, pyr.id, 'POST', `/upi/collect/${r.body.id}/approve`, { fromAccountId: pyr.accountId }, { 'idempotency-key': key() });
    expect(late.body).toMatchObject({ code: 'COLLECT_NOT_PENDING' });
  });

  it('external, merchant and own payers are refused', async () => {
    const req = await newCustomer(ctx, 'Cxreq');
    expect((await collect(req, { payer: 'shop.test@okaxis', amountPaise: 100 })).body.code).toBe('COLLECT_PAYER_EXTERNAL');
    expect((await collect(req, { payer: 'bigbasket@nxbk', amountPaise: 100 })).body.code).toBe('COLLECT_PAYER_EXTERNAL');
    expect((await collect(req, { payer: req.upiId, amountPaise: 100 })).body.code).toBe('SAME_ACCOUNT');
  });
});

// ------------------------------------------------------- Module 02 cleanup

describe('Module 02 OTP-based UPI is retired (ADR-0043 §3)', () => {
  it('POST /banking/payments and /quote with kind=UPI → 422 UPI_MOVED; /banking/upi/resolve is gone', async () => {
    const a = await newCustomer(ctx, 'Moved');
    const body = { kind: 'UPI', fromAccountId: a.accountId, upiId: 'shop.test@okaxis', amountPaise: 10_000 };
    const created = await call(ctx, a.id, 'POST', '/banking/payments', body, { 'idempotency-key': key() });
    expect(created.status).toBe(422);
    expect(created.body.code).toBe('UPI_MOVED');
    expect((await call(ctx, a.id, 'POST', '/banking/payments/quote', body)).body.code).toBe('UPI_MOVED');
    expect((await call(ctx, a.id, 'GET', '/banking/upi/resolve?upiId=shop.test@okaxis')).status).toBe(404);
    expect(await ctx.prisma.payment.count({ where: { customerId: a.id } })).toBe(0);
  });
});
