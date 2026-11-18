/**
 * Shared HTTP integration harness (ADR-0008), the same style as
 * `modules/banking/banking.int.spec.ts`: boots the real AppModule with the
 * main.ts pipes/middleware on a random port, against the real PostgreSQL at
 * DATABASE_URL (backend/.env). The background scheduler is disabled.
 *
 * Test customers get unique `it-<uuid>` identities and are left in place:
 * their AuditLogEntry rows are append-only (ADR-0005).
 *
 * Not a spec file and excluded from the production build (tsconfig.build.json).
 */
import { INestApplication, Type, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AccountType, JournalType } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomInt, randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { ActivationService } from '../modules/customer-identity/activation/activation.service';
import { BankingBootstrapService, SYSTEM } from '../modules/banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../modules/banking/ledger/ledger.service';

process.env.DISABLE_SCHEDULER = 'true';

export interface IntApp {
  app: INestApplication;
  base: string;
  prisma: PrismaService;
}

/** Registers beforeAll/afterAll hooks; the returned object is filled in by beforeAll. */
export function useIntApp(extraControllers: Type<unknown>[] = []): IntApp {
  const ctx = {} as IntApp;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule], controllers: extraControllers }).compile();
    ctx.app = moduleRef.createNestApplication();
    ctx.app.use(cookieParser());
    ctx.app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await ctx.app.listen(0);
    ctx.base = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
    ctx.prisma = ctx.app.get(PrismaService);
  });
  afterAll(async () => {
    await ctx.app?.close();
  });
  return ctx;
}

export interface TestCustomer {
  id: string;
  upiId: string;
  accountId: string;
  accountNumber: string;
}

/** An activated customer (via the real activation recompute → account opening). */
export async function newCustomer(ctx: IntApp, first = 'Ita'): Promise<TestCustomer> {
  const tag = randomUUID().replace(/-/g, '').slice(0, 12);
  const c = await ctx.prisma.customer.create({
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
  await ctx.app.get(ActivationService).recompute(c.id);
  const account = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: c.id, isPrimary: true } });
  const fresh = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
  return { id: c.id, upiId: fresh.upiId!, accountId: account.id, accountNumber: account.accountNumber };
}

export interface CallResult {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string;
}

async function send(ctx: IntApp, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<CallResult> {
  const res = await fetch(`${ctx.base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text };
}

/** Customer call: the Phase 1 session cookie is the customer id. */
export function call(ctx: IntApp, customerId: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return send(ctx, method, path, { cookie: `nexus_session=${customerId}`, ...headers }, body);
}

/** Admin call: `x-admin-id` carries the seeded admin's name or id (ADR-0026 §5); omit it with `null`. */
export function adminCall(ctx: IntApp, admin: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return send(ctx, method, path, { ...(admin === null ? {} : { 'x-admin-id': admin }), ...headers }, body);
}

export const key = () => randomUUID();

const digits = (n: number) => Array.from({ length: n }, () => randomInt(0, 10)).join('');

/**
 * Fixture: a Module 03 ledger account owned by the customer (CREDIT_CARD or
 * DEPOSIT), created directly because the Module 03 services that open them
 * are Phase B. Numbered per TD §7 (`CC-` + 8 digits, `DP-` + deposit number)
 * unless `accountNumber` is given.
 */
export async function productLedgerAccount(
  ctx: IntApp,
  customerId: string,
  type: Extract<AccountType, 'CREDIT_CARD' | 'DEPOSIT'>,
  opts: { accountNumber?: string; overdraftLimitPaise?: bigint } = {},
) {
  return ctx.prisma.account.create({
    data: {
      customerId,
      type,
      accountNumber: opts.accountNumber ?? (type === 'CREDIT_CARD' ? `CC-${digits(8)}` : `DP-0042${digits(6)}`),
      overdraftLimitPaise: opts.overdraftLimitPaise ?? (type === 'CREDIT_CARD' ? 30_000_000n : 0n),
    },
  });
}

/** Fixture: a credit card on a fresh CREDIT_CARD ledger account, with `spentPaise` already outstanding. */
export async function creditCardWithOutstanding(ctx: IntApp, customerId: string, spentPaise: bigint, panLast4 = '5521') {
  const account = await productLedgerAccount(ctx, customerId, 'CREDIT_CARD');
  if (spentPaise > 0n) {
    const settlement = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.CARD_SETTLEMENT);
    await ctx.app.get(LedgerService).post({
      type: JournalType.CARD_PURCHASE,
      description: 'Sandbox Grocers',
      lines: [
        { accountId: account.id, amountPaise: -spentPaise, narration: 'Sandbox Grocers' },
        { accountId: settlement, amountPaise: spentPaise, narration: 'Card purchase' },
      ],
    });
  }
  const card = await ctx.prisma.card.create({
    data: {
      customerId,
      kind: 'CREDIT',
      product: 'SIGNATURE_CREDIT',
      panLast4,
      holderName: 'IT TEST',
      expiryMonth: 8,
      expiryYear: 2030,
      accountId: account.id,
      atmLimitPaise: 0n,
      posLimitPaise: 20_000_000n,
      onlineLimitPaise: 20_000_000n,
      contactlessLimitPaise: 500_000n,
      issuedAt: new Date(),
    },
  });
  return { card, account };
}

/** Fixture: a debit card linked to a bank account. */
export async function debitCard(ctx: IntApp, customerId: string, accountId: string, panLast4 = '4417') {
  // Bank accounts get a debit card automatically on opening (ADR-0019 §1); reuse it.
  const existing = await ctx.prisma.card.findUnique({ where: { activeDebitForAccountId: accountId } });
  if (existing) return existing;
  return ctx.prisma.card.create({
    data: {
      customerId,
      kind: 'DEBIT',
      product: 'PLATINUM_DEBIT',
      panLast4,
      holderName: 'IT TEST',
      expiryMonth: 8,
      expiryYear: 2030,
      accountId,
      activeDebitForAccountId: accountId,
      atmLimitPaise: 5_000_000n,
      posLimitPaise: 20_000_000n,
      onlineLimitPaise: 20_000_000n,
      contactlessLimitPaise: 500_000n,
      issuedAt: new Date(),
    },
  });
}
