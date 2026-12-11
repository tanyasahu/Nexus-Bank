/**
 * HTTP integration tests for Module 02 (ADR-0008: every endpoint needs one).
 *
 * Harness: boots the real AppModule (same pipes/middleware as main.ts) on a
 * random port and talks to it over HTTP with Node's built-in fetch, against
 * the real PostgreSQL at DATABASE_URL (backend/.env). The background
 * scheduler is disabled; jobs are invoked directly where a test needs them.
 *
 * Test customers are created with unique `it-<uuid>` emails and are left in
 * place afterwards: their AuditLogEntry rows are append-only (ADR-0005) and
 * must not be deleted, so neither are the customers they reference.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { ActivationService } from '../customer-identity/activation/activation.service';
import { SandboxClock } from './sandbox/sandbox-clock.service';
import { SchedulesService } from './schedules/schedules.service';

jest.setTimeout(60_000);
process.env.DISABLE_SCHEDULER = 'true';

let app: INestApplication;
let base: string;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app?.close();
});

/** An activated customer (via the real activation recompute → account opening). */
async function newCustomer(first = 'Ita') {
  const tag = randomUUID().replace(/-/g, '').slice(0, 12);
  const c = await prisma.customer.create({
    data: {
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `9${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: first,
      lastName: `Test${tag.slice(0, 4)}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'APPROVED',
    },
  });
  await app.get(ActivationService).recompute(c.id);
  const account = await prisma.account.findFirstOrThrow({ where: { customerId: c.id, isPrimary: true } });
  const fresh = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
  return { id: c.id, upiId: fresh.upiId!, accountId: account.id, accountNumber: account.accountNumber };
}

async function call(customerId: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { cookie: `nexus_session=${customerId}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

const key = () => randomUUID();
const wrongOf = (otp: string) => (otp === '000000' ? '111111' : '000000');
// Sandbox "now" may be fast-forwarded (shared dev DB), so derive dates from the sandbox clock.
const sandboxNow = () => app.get(SandboxClock).now();
const tomorrowIst = () => new Date(sandboxNow().getTime() + 5.5 * 3600_000 + 24 * 3600_000).toISOString().slice(0, 10);

/**
 * A Module 02 OTP payment. (These tests used kind=UPI until Module 08 moved UPI
 * to /upi with a PIN, ADR-0043 §3.) With `to`: an INTERNAL transfer to that
 * customer; without: NEFT to a fresh external payee.
 */
async function otpPayment(c: { id: string; accountId: string }, to?: { accountNumber: string }, amountPaise = 10_000) {
  const ben = to
    ? await call(c.id, 'POST', '/banking/beneficiaries', { kind: 'INTERNAL', accountNumber: to.accountNumber })
    : await call(c.id, 'POST', '/banking/beneficiaries', { kind: 'EXTERNAL', name: 'Shop Test', accountNumber: `9${Date.now()}`.slice(0, 12), ifsc: 'HDFC0001234' });
  expect(ben.status).toBe(201);
  const r = await call(
    c.id,
    'POST',
    '/banking/payments',
    { kind: 'TRANSFER', fromAccountId: c.accountId, beneficiaryId: ben.body.id, mode: to ? 'INTERNAL' : 'NEFT', amountPaise },
    { 'idempotency-key': key() },
  );
  expect(r.status).toBe(201);
  return r.body as { paymentId: string; devOtp: string; otpExpiresAt: string; status: string };
}

async function scheduleFor(a: { id: string; accountId: string }, b: { accountNumber: string }, amountPaise = 10_000) {
  const ben = await call(a.id, 'POST', '/banking/beneficiaries', { kind: 'INTERNAL', accountNumber: b.accountNumber });
  expect(ben.status).toBe(201);
  const s = await call(
    a.id,
    'POST',
    '/banking/schedules',
    { fromAccountId: a.accountId, beneficiaryId: ben.body.id, mode: 'INTERNAL', amountPaise, frequency: 'MONTHLY', startDate: tomorrowIst() },
    { 'idempotency-key': key() },
  );
  expect(s.status).toBe(201);
  return s.body as { scheduleId: string; devOtp: string; status: string };
}

describe('POST /banking/payments/:id/confirm + resend-otp — OTP limits across resends', () => {
  it('3 wrong codes in total (with a resend in between) fails the payment as authentication failed', async () => {
    const a = await newCustomer();
    const p = await otpPayment(a);
    for (const left of [2, 1]) {
      const r = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: wrongOf(p.devOtp) }, { 'idempotency-key': key() });
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'OTP_INVALID', attemptsLeft: left });
    }
    const resent = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/resend-otp`);
    expect(resent.status).toBe(200);
    const third = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: wrongOf(resent.body.devOtp) }, { 'idempotency-key': key() });
    expect(third.status).toBe(200);
    expect(third.body).toMatchObject({ paymentId: p.paymentId, status: 'FAILED', failureCode: 'AUTH_FAILED' });
  });

  it('allows 3 resends and returns 422 OTP_RESEND_LIMIT on the 4th', async () => {
    const a = await newCustomer();
    const p = await otpPayment(a);
    for (let i = 0; i < 3; i++) {
      const r = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/resend-otp`);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ otpExpiresAt: expect.any(String), devOtp: expect.stringMatching(/^\d{6}$/) });
    }
    const fourth = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/resend-otp`);
    expect(fourth.status).toBe(422);
    expect(fourth.body).toMatchObject({ code: 'OTP_RESEND_LIMIT', message: expect.stringContaining('3 times') });
  });
});

describe('POST /banking/payments/:id/confirm — Idempotency-Key', () => {
  it('requires the header', async () => {
    const a = await newCustomer();
    const p = await otpPayment(a);
    const r = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: p.devOtp });
    expect(r.status).toBe(400);
  });

  it('replaying the same key returns the same receipt and moves money once', async () => {
    const a = await newCustomer('Ana');
    const b = await newCustomer('Ben');
    const p = await otpPayment(a, b, 12_345);
    const k = key();
    const first = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: p.devOtp }, { 'idempotency-key': k });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'SUCCESS', amountPaise: 12_345 });
    const again = await call(a.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: '999999' }, { 'idempotency-key': k });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    const credits = await prisma.ledgerPosting.count({ where: { accountId: b.accountId, amountPaise: 12_345n } });
    expect(credits).toBe(1);
  });
});

describe('POST /banking/schedules/:id/confirm — 3rd wrong OTP', () => {
  it('returns 200 with status CANCELLED + failureReason AUTHENTICATION_FAILED, and audit-logs it', async () => {
    const a = await newCustomer('Cara');
    const b = await newCustomer('Dev');
    const s = await scheduleFor(a, b);
    for (const left of [2, 1]) {
      const r = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: wrongOf(s.devOtp) }, { 'idempotency-key': key() });
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'OTP_INVALID', attemptsLeft: left });
    }
    const third = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: wrongOf(s.devOtp) }, { 'idempotency-key': key() });
    expect(third.status).toBe(200);
    expect(third.body).toMatchObject({ id: s.scheduleId, status: 'CANCELLED', failureReason: 'AUTHENTICATION_FAILED' });
    const audit = await prisma.auditLogEntry.findFirst({ where: { customerId: a.id, action: 'SCHEDULE_AUTH_FAILED' } });
    expect(audit).toMatchObject({ reason: 'AUTHENTICATION_FAILED' });
  });

  it('requires the Idempotency-Key header and replays the same response for the same key', async () => {
    const a = await newCustomer('Eli');
    const b = await newCustomer('Fay');
    const s = await scheduleFor(a, b);
    const missing = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: s.devOtp });
    expect(missing.status).toBe(400);
    const k = key();
    const first = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: s.devOtp }, { 'idempotency-key': k });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'ACTIVE', failureReason: null });
    const again = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: '999999' }, { 'idempotency-key': k });
    expect(again.body).toEqual(first.body);
  });
});

describe('POST /banking/schedules/:id/otp/resend', () => {
  it('returns { otpExpiresAt, devOtp }, caps at 3 resends, and the latest code confirms', async () => {
    const a = await newCustomer('Gia');
    const b = await newCustomer('Hal');
    const s = await scheduleFor(a, b);
    let latest = s.devOtp;
    for (let i = 0; i < 3; i++) {
      const r = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/otp/resend`);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ otpExpiresAt: expect.any(String), devOtp: expect.stringMatching(/^\d{6}$/) });
      latest = r.body.devOtp;
    }
    const fourth = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/otp/resend`);
    expect(fourth.status).toBe(422);
    expect(fourth.body).toMatchObject({ code: 'OTP_RESEND_LIMIT' });
    const ok = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: latest }, { 'idempotency-key': key() });
    expect(ok.body).toMatchObject({ status: 'ACTIVE' });
    const after = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/otp/resend`);
    expect(after.status).toBe(422);
    expect(after.body).toMatchObject({ code: 'NOT_AWAITING_OTP' });
  });
});

describe('Scheduled run refused by a rule — recorded as a FAILED payment', () => {
  it('persists a FAILED payment linked to the schedule, shows it in history, audits it, and moves no money', async () => {
    const a = await newCustomer('Ivy');
    const b = await newCustomer('Jai');
    // ₹5,00,000 > ₹1,00,000 balance (and > new-payee cap): refused at create.
    const s = await scheduleFor(a, b, 50_000_000);
    const ok = await call(a.id, 'POST', `/banking/schedules/${s.scheduleId}/confirm`, { otp: s.devOtp }, { 'idempotency-key': key() });
    expect(ok.body.status).toBe('ACTIVE');
    // Fixture: make the schedule due now instead of tomorrow 09:00 IST.
    await prisma.scheduledTransfer.update({ where: { id: s.scheduleId }, data: { nextRunAt: new Date(sandboxNow().getTime() - 60_000) } });
    const before = await prisma.account.findUniqueOrThrow({ where: { id: a.accountId } });

    await app.get(SchedulesService).runDue();

    const failed = await prisma.payment.findFirst({ where: { scheduledTransferId: s.scheduleId } });
    expect(failed).toMatchObject({ status: 'FAILED', amountPaise: 50_000_000n, journalEntryId: null });
    expect(failed!.failureCode).toMatch(/^(INSUFFICIENT_FUNDS|LIMIT_NEW_BENEFICIARY)$/);
    const history = await call(a.id, 'GET', '/banking/payments');
    expect(history.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ paymentId: failed!.id, status: 'FAILED' })]));
    const audit = await prisma.auditLogEntry.findFirst({ where: { customerId: a.id, action: 'PAYMENT_FAILED' } });
    expect(audit).not.toBeNull();
    const after = await prisma.account.findUniqueOrThrow({ where: { id: a.accountId } });
    expect(after.balancePaise).toBe(before.balancePaise);
    const sched = await prisma.scheduledTransfer.findUniqueOrThrow({ where: { id: s.scheduleId } });
    expect(sched).toMatchObject({ status: 'ACTIVE', runsDone: 1 }); // the schedule continues
  });
});

describe('POST /banking/accounts — 5-account cap under concurrency', () => {
  it('six concurrent opens on a 1-account customer create exactly 4 (5 total)', async () => {
    const a = await newCustomer('Kai');
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call(a.id, 'POST', '/banking/accounts', { type: 'SAVINGS' }, { 'idempotency-key': key() })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    const refused = results.filter((r) => r.status === 422);
    expect(refused).toHaveLength(2);
    refused.forEach((r) => expect(r.body).toMatchObject({ code: 'ACCOUNT_LIMIT_REACHED' }));
    expect(await prisma.account.count({ where: { customerId: a.id, status: 'ACTIVE' } })).toBe(5);
  });

  it('returns AccountSummary with nickname null and 3.50% for SALARY', async () => {
    const a = await newCustomer('Lia');
    const r = await call(a.id, 'POST', '/banking/accounts', { type: 'SALARY' }, { 'idempotency-key': key() });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ type: 'SALARY', nickname: null, interestRateBps: 350 });
  });
});
