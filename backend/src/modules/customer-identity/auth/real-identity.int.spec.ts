/**
 * Module 07 keycloak/twilio-mode HTTP integration test (TD §8, ADR-0038..0041).
 *
 * Needs the real Keycloak container provisioned by `npm run keycloak:setup`
 * (realm nexus-bank, client secret from backend/.env) and PostgreSQL. Twilio is
 * an in-test HTTP fake (TWILIO_VERIFY_BASE_URL), so no SMS is ever sent and no
 * real Twilio credential is used. No email is sent either: the verify-email
 * "click" is stood in for by setting emailVerified through the Admin API.
 *
 * Skipped, with a log line, when `${KEYCLOAK_URL}/realms/nexus-bank` is
 * unreachable. The admin tests also need an ACTIVE IAM admin provisioned by
 * keycloak:setup and KEYCLOAK_DEMO_ADMIN_PASSWORD in backend/.env.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import * as http from 'http';
import { AddressInfo } from 'net';
import { AppModule } from '../../../app.module';
import { PrismaService } from '../../../prisma/prisma.service';
import { keycloakUsernameFor } from '../../admin-console/users/admin-users.rules';
import { keycloakSettings } from './identity-config';
import { KeycloakClient } from './keycloak.client';

jest.setTimeout(120_000);

// Override the jest-env.ts sandbox defaults before the app is built (modes are read per call).
process.env.IDENTITY_PROVIDER = 'keycloak';
process.env.SMS_OTP_PROVIDER = 'twilio';
process.env.DISABLE_SCHEDULER = 'true';

// ---------------------------------------------------------------- fake Twilio

interface FakeReply {
  status: number;
  body: unknown;
}
const twilio = {
  requests: [] as Array<{ path: string; auth: string; form: Record<string, string> }>,
  sendReply: { status: 201, body: { status: 'pending' } } as FakeReply,
  checkReply: { status: 200, body: { status: 'approved' } } as FakeReply,
};
const fakeTwilio = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const path = req.url ?? '';
    twilio.requests.push({ path, auth: String(req.headers.authorization ?? ''), form: Object.fromEntries(new URLSearchParams(raw)) });
    const reply = path.endsWith('/Verifications') ? twilio.sendReply : path.endsWith('/VerificationCheck') ? twilio.checkReply : { status: 404, body: {} };
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
});

// ---------------------------------------------------------------- app + helpers

let reachable = false;
let app: INestApplication;
let base: string;
let prisma: PrismaService;
let kc: KeycloakClient;
const createdSubs: string[] = [];

const skipped = () => {
  if (!reachable) console.warn('[real-identity.int] skipped: Keycloak realm not reachable');
  return !reachable;
};

beforeAll(async () => {
  const realmUrl = `${keycloakSettings().issuer}`;
  try {
    reachable = (await fetch(realmUrl, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    reachable = false;
  }
  if (!reachable) {
    console.warn(`[real-identity.int] Keycloak not reachable at ${realmUrl}; skipping the keycloak-mode suite.`);
    return;
  }

  await new Promise<void>((r) => fakeTwilio.listen(0, '127.0.0.1', r));
  process.env.TWILIO_VERIFY_BASE_URL = `http://127.0.0.1:${(fakeTwilio.address() as AddressInfo).port}`;
  process.env.TWILIO_ACCOUNT_SID = 'ACfake';
  process.env.TWILIO_AUTH_TOKEN = 'fake-token';
  process.env.TWILIO_VERIFY_SERVICE_SID = 'VAfake';
  process.env.TWILIO_DAILY_SEND_CAP = '1000';

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  prisma = app.get(PrismaService);
  kc = app.get(KeycloakClient);
});

afterAll(async () => {
  if (reachable) {
    for (const sub of createdSubs) await kc.deleteUser(sub).catch(() => undefined);
  }
  await app?.close();
  if (fakeTwilio.listening) await new Promise<void>((r) => fakeTwilio.close(() => r()));
  process.env.IDENTITY_PROVIDER = 'sandbox';
  process.env.SMS_OTP_PROVIDER = 'sandbox';
});

type Jar = Record<string, string>;

/** Applies Set-Cookie headers to a jar (an expired/empty cookie removes the entry). */
function absorb(jar: Jar, res: Response) {
  for (const line of res.headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim();
    const value = decodeURIComponent(pair.slice(i + 1).trim());
    const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim())) || value === '';
    if (expired) delete jar[name];
    else jar[name] = value;
  }
  return jar;
}

const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('; ');

async function req(method: string, path: string, opts: { jar?: Jar; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(opts.jar ? { cookie: cookieHeader(opts.jar) } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  if (opts.jar) absorb(opts.jar, res);
  const text = await res.text();
  let body: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body, res };
}

const isJwt = (v: string | undefined) => typeof v === 'string' && v.split('.').length === 3;

function identity() {
  const tag = randomUUID().replace(/-/g, '');
  return {
    email: `it-kc-${tag.slice(0, 16)}@test.nexus.local`,
    mobile: `6${String(parseInt(tag.slice(0, 10), 16) % 1_000_000_000).padStart(9, '0')}`,
  };
}

const PASSWORD = 'Kc!Passw0rd-it';

async function register() {
  const id = identity();
  const jar: Jar = {};
  const r = await req('POST', '/registration/submit', {
    jar,
    body: { ...id, firstName: 'Kira', lastName: 'Cloak', password: PASSWORD, consentAccepted: true },
  });
  expect(r.status).toBe(201);
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: r.body.customerId } });
  createdSubs.push(customer.authIdentityId);
  return { ...id, jar, customer };
}

// ---------------------------------------------------------------- customers

describe('keycloak mode — customer session', () => {
  it('registration creates a Keycloak user, stores no password, and sets JWT cookies', async () => {
    if (skipped()) return;
    const { jar, customer } = await register();
    expect(isJwt(jar.nexus_session)).toBe(true);
    expect(jar.nexus_refresh).toEqual(expect.any(String));
    expect(customer.passwordHash).toBeNull();
    expect(customer.authIdentityId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await req('GET', '/kyc/status', { jar })).status).toBe(200);
  });

  it('banking routes stay gated (not activated → 403; anonymous → 403)', async () => {
    if (skipped()) return;
    const { jar } = await register();
    expect((await req('GET', '/banking/overview', { jar })).status).toBe(403);
    expect((await req('GET', '/banking/overview')).status).toBe(403);
  });

  it('login: wrong password → 401; right password → cookies, and no tokens in the body', async () => {
    if (skipped()) return;
    const { email, customer } = await register();
    const bad = await req('POST', '/auth/login', { body: { customerIdOrMobile: email, password: 'Wrong!Passw0rd' } });
    expect(bad.status).toBe(401);
    expect(bad.body.message).toBe('Invalid credentials.');

    const jar: Jar = {};
    const ok = await req('POST', '/auth/login', { jar, body: { customerIdOrMobile: customer.mobile, password: PASSWORD } });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ customerId: customer.id, activated: false, expiresInSeconds: expect.any(Number) });
    expect(isJwt(jar.nexus_session)).toBe(true);
    expect(jar.nexus_refresh).toEqual(expect.any(String));
  });

  it('a tampered access cookie is treated as anonymous and cleared', async () => {
    if (skipped()) return;
    const { jar } = await register();
    const [h, p, s] = jar.nexus_session.split('.');
    const tampered: Jar = { nexus_session: `${h}.${p}.${s.slice(0, -4)}${s.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'}` };
    const r = await req('GET', '/kyc/status', { jar: tampered });
    expect(r.status).toBe(401);
    expect(tampered.nexus_session).toBeUndefined();
  });

  it('a sandbox-style cookie (raw customer id) does not authenticate in keycloak mode', async () => {
    if (skipped()) return;
    const { customer } = await register();
    expect((await req('GET', '/kyc/status', { jar: { nexus_session: customer.id } })).status).toBe(401);
  });

  it('logout revokes the refresh token and clears the cookies', async () => {
    if (skipped()) return;
    const { jar } = await register();
    const refresh = jar.nexus_refresh;
    const out = await req('POST', '/auth/logout', { jar });
    expect(out.status).toBe(201);
    expect(jar.nexus_session).toBeUndefined();
    expect(jar.nexus_refresh).toBeUndefined();
    await expect(kc.refreshGrant(refresh)).rejects.toMatchObject({ error: 'invalid_grant' });
  });

  it('email confirm: 400 EMAIL_NOT_YET_VERIFIED until Keycloak says verified, then VERIFIED + audit', async () => {
    if (skipped()) return;
    const { jar, customer } = await register();
    const early = await req('POST', '/verification/email/confirm', { jar, body: {} });
    expect(early.status).toBe(400);
    expect(early.body.code).toBe('EMAIL_NOT_YET_VERIFIED');

    await kc.updateUser(customer.authIdentityId, { emailVerified: true }); // stands in for the link click
    const ok = await req('POST', '/verification/email/confirm', { jar, body: {} });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ state: 'VERIFIED' });
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).emailVerified).toBe(true);
    expect(await prisma.auditLogEntry.count({ where: { customerId: customer.id, action: 'EMAIL_VERIFIED' } })).toBe(1);
  });

  it('reset-password answers 400 RESET_VIA_EMAIL_LINK', async () => {
    if (skipped()) return;
    const r = await req('POST', '/auth/reset-password', { body: { token: 'anything', newPassword: 'New!Passw0rd' } });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('RESET_VIA_EMAIL_LINK');
  });
});

describe('twilio mode — onboarding mobile OTP through the fake', () => {
  it('send (no devOtp) → pending → 404 expired → approved', async () => {
    if (skipped()) return;
    const { jar, customer } = await register();
    twilio.sendReply = { status: 201, body: { status: 'pending' } };
    const sent = await req('POST', '/verification/mobile/send-otp', { jar });
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ state: 'PENDING', expiresInSeconds: 600 });
    const call = twilio.requests[twilio.requests.length - 1];
    expect(call.path).toBe('/v2/Services/VAfake/Verifications');
    expect(call.form).toEqual({ To: `+91${customer.mobile}`, Channel: 'sms' });
    expect(call.auth).toBe(`Basic ${Buffer.from('ACfake:fake-token').toString('base64')}`);

    twilio.checkReply = { status: 200, body: { status: 'pending' } };
    const wrong = await req('POST', '/verification/mobile/confirm-otp', { jar, body: { otp: '111111' } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toBe('Incorrect OTP.');

    twilio.checkReply = { status: 404, body: { code: 20404 } };
    const expired = await req('POST', '/verification/mobile/confirm-otp', { jar, body: { otp: '111111' } });
    expect(expired.status).toBe(400);
    expect(expired.body.message).toBe('OTP expired. Request a new one.');

    twilio.checkReply = { status: 200, body: { status: 'approved' } };
    const ok = await req('POST', '/verification/mobile/confirm-otp', { jar, body: { otp: '123456' } });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ state: 'VERIFIED' });
    expect(twilio.requests[twilio.requests.length - 1].form).toEqual({ To: `+91${customer.mobile}`, Code: '123456' });
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).mobileVerified).toBe(true);
  });

  it('Twilio 21608 → 400 MOBILE_NOT_ALLOWED_ON_TRIAL', async () => {
    if (skipped()) return;
    const { jar } = await register();
    twilio.sendReply = { status: 400, body: { code: 21608, message: 'unverified number' } };
    const r = await req('POST', '/verification/mobile/send-otp', { jar });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('MOBILE_NOT_ALLOWED_ON_TRIAL');
    twilio.sendReply = { status: 201, body: { status: 'pending' } };
  });
});

// ---------------------------------------------------------------- admins

describe('keycloak mode — admin session', () => {
  async function provisionedIam() {
    const admin = await prisma.adminUser.findFirst({ where: { roleCode: 'IAM_ADMINISTRATOR', status: 'ACTIVE', authIdentityId: { not: null } } });
    if (!admin || !process.env.KEYCLOAK_DEMO_ADMIN_PASSWORD) {
      console.warn('[real-identity.int] admin tests skipped: run `npm run keycloak:setup` and set KEYCLOAK_DEMO_ADMIN_PASSWORD.');
      return null;
    }
    return admin;
  }

  it('admin login sets admin cookies; a permission-checked call works through the cookie', async () => {
    if (skipped()) return;
    const admin = await provisionedIam();
    if (!admin) return;
    const bad = await req('POST', '/admin/auth/login', { body: { username: keycloakUsernameFor(admin.name), password: 'definitely-wrong' } });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('ADMIN_SIGNIN_FAILED');

    const jar: Jar = {};
    const ok = await req('POST', '/admin/auth/login', {
      jar,
      body: { username: keycloakUsernameFor(admin.name), password: process.env.KEYCLOAK_DEMO_ADMIN_PASSWORD },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: admin.id, name: admin.name, role: { code: 'IAM_ADMINISTRATOR' } });
    expect(isJwt(jar.nexus_admin_session)).toBe(true);

    expect((await req('GET', '/admin/users', { jar })).status).toBe(200);
    expect((await req('GET', '/admin/me', { jar })).body.id).toBe(admin.id);

    const out = await req('POST', '/admin/auth/logout', { jar });
    expect(out.status).toBe(200);
    expect(jar.nexus_admin_session).toBeUndefined();
    expect(await prisma.auditLogEntry.count({ where: { actorId: admin.id, action: { in: ['ADMIN_LOGIN', 'ADMIN_LOGOUT'] } } })).toBeGreaterThanOrEqual(2);
  });

  it('the x-admin-id header is ignored in keycloak mode', async () => {
    if (skipped()) return;
    const anyAdmin = await prisma.adminUser.findFirstOrThrow({ where: { status: 'ACTIVE' } });
    const r = await req('GET', '/admin/me', { headers: { 'x-admin-id': anyAdmin.id } });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('ADMIN_UNKNOWN');
  });
});
