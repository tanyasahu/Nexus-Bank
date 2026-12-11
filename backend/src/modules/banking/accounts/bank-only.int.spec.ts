/**
 * [B2] Bank-only paths (cards-loans-deposits technical-design §1, §9.2 items
 * 1, 2 and 7; §13 "[B2] Bank-only paths"). A customer's CREDIT_CARD and
 * DEPOSIT ledger accounts must never be usable where a bank account is meant:
 * own-but-not-bank → 422 ACCOUNT_NOT_ELIGIBLE; someone else's or unknown → 404
 * (one answer for both). The loan/deposit/foreclosure paths are Phase B.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomInt, randomUUID } from 'crypto';
import { call, key, newCustomer, productLedgerAccount, TestCustomer, useIntApp } from '../../../test-support/int-harness';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

jest.setTimeout(90_000);
const ctx = useIntApp();

const tomorrowIst = () =>
  new Date(ctx.app.get(SandboxClock).now().getTime() + 5.5 * 3600_000 + 24 * 3600_000).toISOString().slice(0, 10);
const numericNumber = () => `50${Array.from({ length: 10 }, () => randomInt(0, 10)).join('')}`;

let owner: TestCustomer;
let other: TestCustomer;
let ownIds: { cc: string; dep: string; ccNumber: string; depNumber: string };

beforeAll(async () => {
  owner = await newCustomer(ctx, 'Owen');
  other = await newCustomer(ctx, 'Otto');
  const cc = await productLedgerAccount(ctx, owner.id, 'CREDIT_CARD');
  const dep = await productLedgerAccount(ctx, owner.id, 'DEPOSIT');
  ownIds = { cc: cc.id, dep: dep.id, ccNumber: cc.accountNumber, depNumber: dep.accountNumber };
});

const kinds = () => [
  ['CREDIT_CARD', ownIds.cc],
  ['DEPOSIT', ownIds.dep],
] as const;

describe('GET /banking/accounts', () => {
  it('lists bank accounts only', async () => {
    const r = await call(ctx, owner.id, 'GET', '/banking/accounts');
    expect(r.status).toBe(200);
    const ids = r.body.map((a: { id: string }) => a.id);
    expect(ids).toEqual([owner.accountId]);
  });
});

describe('Account routes with a non-bank account id', () => {
  const paths = (id: string) => [
    `/banking/accounts/${id}`,
    `/banking/accounts/${id}/activity`,
    `/banking/accounts/${id}/balance-history`,
    `/banking/accounts/${id}/statement?format=csv`,
    `/banking/transactions?accountId=${id}`,
  ];

  it('own CREDIT_CARD / DEPOSIT account → 422 ACCOUNT_NOT_ELIGIBLE', async () => {
    for (const [, id] of kinds()) {
      for (const path of paths(id)) {
        const r = await call(ctx, owner.id, 'GET', path);
        expect({ path, status: r.status, code: r.body?.code }).toEqual({ path, status: 422, code: 'ACCOUNT_NOT_ELIGIBLE' });
      }
    }
  });

  it('another customer’s account → 404, the same body as an unknown id', async () => {
    const unknown = await call(ctx, other.id, 'GET', `/banking/accounts/${randomUUID()}`);
    expect(unknown.status).toBe(404);
    for (const [, id] of kinds()) {
      for (const path of paths(id)) {
        const r = await call(ctx, other.id, 'GET', path);
        expect({ path, status: r.status }).toEqual({ path, status: 404 });
        expect(r.body).toEqual(unknown.body);
      }
    }
  });
});

describe('Payments: fromAccountId must be a bank account', () => {
  const bodies = (from: string) => [
    { kind: 'TRANSFER', fromAccountId: from, toOwnAccountId: owner.accountId, amountPaise: 10_000 },
    // kind UPI left Module 02 in Module 08 (ADR-0043 §3): the UPI source check is in upi.int.spec.ts.
    { kind: 'BILL', fromAccountId: from, billerId: 'bescom', consumerNumber: '1234567', amountPaise: 10_000 },
  ];

  it('own non-bank account as the source → 422 ACCOUNT_NOT_ELIGIBLE (quote and create)', async () => {
    for (const [, id] of kinds()) {
      for (const body of bodies(id)) {
        const q = await call(ctx, owner.id, 'POST', '/banking/payments/quote', body);
        expect({ kind: body.kind, status: q.status, code: q.body?.code }).toEqual({ kind: body.kind, status: 422, code: 'ACCOUNT_NOT_ELIGIBLE' });
      }
      const created = await call(ctx, owner.id, 'POST', '/banking/payments', bodies(id)[0], { 'idempotency-key': key() });
      expect(created.status).toBe(422);
      expect(created.body).toMatchObject({ code: 'ACCOUNT_NOT_ELIGIBLE' });
    }
  });

  it('another customer’s non-bank account as the source → 404', async () => {
    for (const [, id] of kinds()) {
      for (const body of bodies(id)) {
        const q = await call(ctx, other.id, 'POST', '/banking/payments/quote', { ...body, toOwnAccountId: body.toOwnAccountId ? other.accountId : undefined });
        expect({ kind: body.kind, status: q.status }).toEqual({ kind: body.kind, status: 404 });
      }
    }
  });

  it('own-transfer toOwnAccountId = own non-bank account → 422 ACCOUNT_NOT_ELIGIBLE; another customer’s → 404', async () => {
    for (const [, id] of kinds()) {
      const own = await call(ctx, owner.id, 'POST', '/banking/payments/quote', { kind: 'TRANSFER', fromAccountId: owner.accountId, toOwnAccountId: id, amountPaise: 10_000 });
      expect(own.status).toBe(422);
      expect(own.body).toMatchObject({ code: 'ACCOUNT_NOT_ELIGIBLE' });
      const theirs = await call(ctx, other.id, 'POST', '/banking/payments/quote', { kind: 'TRANSFER', fromAccountId: other.accountId, toOwnAccountId: id, amountPaise: 10_000 });
      expect(theirs.status).toBe(404);
    }
  });
});

describe('Schedules: fromAccountId must be a bank account', () => {
  const body = (from: string) => ({
    fromAccountId: from,
    beneficiaryId: randomUUID(),
    mode: 'INTERNAL',
    amountPaise: 10_000,
    frequency: 'MONTHLY',
    startDate: tomorrowIst(),
  });

  it('own non-bank account → 422 ACCOUNT_NOT_ELIGIBLE; another customer’s → 404', async () => {
    for (const [, id] of kinds()) {
      const own = await call(ctx, owner.id, 'POST', '/banking/schedules', body(id), { 'idempotency-key': key() });
      expect(own.status).toBe(422);
      expect(own.body).toMatchObject({ code: 'ACCOUNT_NOT_ELIGIBLE' });
      const theirs = await call(ctx, other.id, 'POST', '/banking/schedules', body(id), { 'idempotency-key': key() });
      expect(theirs.status).toBe(404);
    }
  });
});

describe('Payee lookup and add(INTERNAL) resolve bank accounts only', () => {
  it('another customer’s lookup of a CC-/DP- number → 404', async () => {
    for (const n of [ownIds.ccNumber, ownIds.depNumber]) {
      const r = await call(ctx, other.id, 'GET', `/banking/beneficiaries/lookup?accountNumber=${encodeURIComponent(n)}`);
      expect(r.status).toBe(404);
    }
  });

  it('a non-bank account is not found even if it had a numeric number (type filter, not just numbering)', async () => {
    for (const type of ['CREDIT_CARD', 'DEPOSIT'] as const) {
      const legacy = await productLedgerAccount(ctx, owner.id, type, { accountNumber: numericNumber() });
      const look = await call(ctx, other.id, 'GET', `/banking/beneficiaries/lookup?accountNumber=${legacy.accountNumber}`);
      expect(look.status).toBe(404);
      const add = await call(ctx, other.id, 'POST', '/banking/beneficiaries', { kind: 'INTERNAL', accountNumber: legacy.accountNumber });
      expect(add.status).toBe(422);
      expect(add.body).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    }
  });

  it('a bank account is still found', async () => {
    const r = await call(ctx, other.id, 'GET', `/banking/beneficiaries/lookup?accountNumber=${owner.accountNumber}`);
    expect(r.status).toBe(200);
  });
});

describe('UPI handles point at BANK accounts only (Module 08: /upi replaced /banking/upi/resolve)', () => {
  it('a handle can’t be pointed at a card/deposit ledger account; a non-bank account flagged primary changes nothing', async () => {
    const payee = await newCustomer(ctx, 'Upa');
    await ctx.prisma.account.update({ where: { id: payee.accountId }, data: { isPrimary: false } });
    const card = await productLedgerAccount(ctx, payee.id, 'CREDIT_CARD');
    await ctx.prisma.account.update({ where: { id: card.id }, data: { isPrimary: true } });
    const relink = await call(ctx, payee.id, 'PATCH', `/upi/handles/${encodeURIComponent(payee.upiId)}`, { accountId: card.id });
    expect(relink.status).toBe(422);
    expect(relink.body).toMatchObject({ code: 'ACCOUNT_NOT_ELIGIBLE' });
    const handle = await ctx.prisma.upiHandle.findUniqueOrThrow({ where: { handle: payee.upiId } });
    expect(handle.accountId).toBe(payee.accountId);
    expect((await call(ctx, owner.id, 'GET', '/banking/upi/resolve?upiId=x@nxbk')).status).toBe(404);
  });
});

describe('POST /banking/accounts — the 5-account limit counts ACTIVE bank accounts only', () => {
  it('a customer with 4 card/deposit ledger accounts can still open 4 more bank accounts', async () => {
    const c = await newCustomer(ctx, 'Lim');
    for (const type of ['CREDIT_CARD', 'CREDIT_CARD', 'DEPOSIT', 'DEPOSIT'] as const) await productLedgerAccount(ctx, c.id, type);
    for (let i = 0; i < 4; i++) {
      const r = await call(ctx, c.id, 'POST', '/banking/accounts', { type: 'SAVINGS' }, { 'idempotency-key': key() });
      expect(r.status).toBe(201);
    }
    const fifth = await call(ctx, c.id, 'POST', '/banking/accounts', { type: 'CURRENT' }, { 'idempotency-key': key() });
    expect(fifth.status).toBe(422);
    expect(fifth.body).toMatchObject({ code: 'ACCOUNT_LIMIT_REACHED' });
  });
});

describe('account.opened event (TD §9.2 item 7)', () => {
  it('is emitted after commit for the initial savings account and for extra accounts', async () => {
    const seen: Array<{ accountId: string; customerId: string; type: string }> = [];
    const listener = (e: { accountId: string; customerId: string; type: string }) => {
      seen.push(e);
    };
    const events = ctx.app.get(EventEmitter2);
    events.on('account.opened', listener);
    try {
      const c = await newCustomer(ctx, 'Evt');
      const extra = await call(ctx, c.id, 'POST', '/banking/accounts', { type: 'CURRENT' }, { 'idempotency-key': key() });
      expect(extra.status).toBe(201);
      const mine = seen.filter((e) => e.customerId === c.id);
      expect(mine).toEqual([
        { accountId: c.accountId, customerId: c.id, type: 'SAVINGS' },
        { accountId: extra.body.id, customerId: c.id, type: 'CURRENT' },
      ]);
      // After commit: the account is visible to a fresh read when the event fires.
      expect(await ctx.prisma.account.count({ where: { id: { in: mine.map((e) => e.accountId) } } })).toBe(2);
    } finally {
      events.off('account.opened', listener);
    }
  });
});
