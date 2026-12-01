/**
 * Registration HTTP integration tests (ADR-0008), against the real DB.
 *
 * Regression for an account-takeover bug: submit()/saveDraft() looked up an
 * "existing draft" by email+mobile without checking it was still a draft, so
 * re-registering with a completed customer's email+mobile overwrote their
 * password and set a session cookie for THEIR account.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import { AppModule } from '../../../app.module';
import { PrismaService } from '../../../prisma/prisma.service';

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

function identity() {
  const tag = randomUUID().replace(/-/g, '');
  return {
    email: `it-reg-${tag.slice(0, 16)}@test.nexus.local`,
    mobile: `7${String(parseInt(tag.slice(0, 10), 16) % 1_000_000_000).padStart(9, '0')}`,
  };
}

const post = (path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const submitBody = (id: { email: string; mobile: string }, password: string, firstName = 'Victim') => ({
  ...id, firstName, lastName: 'Customer', password, consentAccepted: true,
});

describe('POST /registration/submit', () => {
  it('cannot re-register over a completed customer (no password overwrite, no session)', async () => {
    const id = identity();
    const first = await post('/registration/submit', submitBody(id, 'Victim!Passw0rd'));
    expect(first.status).toBeLessThan(300);
    const victim = await prisma.customer.findFirstOrThrow({ where: { email: id.email } });
    await prisma.customer.update({ where: { id: victim.id }, data: { emailVerified: true } });

    const attack = await post('/registration/submit', submitBody(id, 'Attacker!Passw0rd', 'Attacker'));
    expect(attack.status).toBe(400);
    expect(attack.headers.get('set-cookie')).toBeNull();
    expect((await attack.json()).message).toBe('This email or mobile number is already in use.');

    const after = await prisma.customer.findUniqueOrThrow({ where: { id: victim.id } });
    expect(after.passwordHash).toBe(victim.passwordHash);
    expect(after.authIdentityId).toBe(victim.authIdentityId);
    expect(after.firstName).toBe('Victim');
  });

  it('still completes a genuine unfinished draft', async () => {
    const id = identity();
    const draft = await post('/registration', { ...id, firstName: 'Drafty', step: '1' });
    expect(draft.status).toBeLessThan(300);
    const res = await post('/registration/submit', submitBody(id, 'Drafty!Passw0rd', 'Drafty'));
    expect(res.status).toBeLessThan(300);
    const c = await prisma.customer.findFirstOrThrow({ where: { email: id.email } });
    expect(c.registrationStep).toBeNull();
    expect(await prisma.customer.count({ where: { email: id.email } })).toBe(1);
  });
});

describe('POST /registration (draft autosave)', () => {
  it('cannot reopen a completed customer as a draft', async () => {
    const id = identity();
    expect((await post('/registration/submit', submitBody(id, 'Victim!Passw0rd'))).status).toBeLessThan(300);

    const res = await post('/registration', { ...id, firstName: 'Attacker', step: '1' });
    expect(res.status).toBe(400);
    const c = await prisma.customer.findFirstOrThrow({ where: { email: id.email } });
    expect(c.registrationStep).toBeNull();
    expect(c.firstName).toBe('Victim');
  });
});

describe('Module 07 sandbox contract (TD §8)', () => {
  it('GET /auth/config reports sandbox mode (jest forces it)', async () => {
    const res = await fetch(`${base}/auth/config`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ identityProvider: 'sandbox', smsOtpProvider: 'sandbox' });
  });

  it('POST /verification/email/confirm without a token is 400 in sandbox mode', async () => {
    const id = identity();
    const reg = await post('/registration/submit', submitBody(id, 'Tokenless!Passw0rd', 'Tokenless'));
    expect(reg.status).toBeLessThan(300);
    const { customerId } = await reg.json();
    const cookie = `nexus_session=${customerId}`;
    const send = await fetch(`${base}/verification/email/send`, { method: 'POST', headers: { cookie } });
    expect((await send.json()).devToken).toEqual(expect.any(String));
    const res = await fetch(`${base}/verification/email/confirm`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Invalid verification token.');
    const c = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(c.emailVerified).toBe(false);
  });
});
