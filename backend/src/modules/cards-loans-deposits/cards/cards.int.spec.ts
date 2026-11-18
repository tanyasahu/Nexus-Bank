/**
 * Cards HTTP integration (cards-loans-deposits TD §5.2, §13 "Cards", [B4]),
 * real AppModule + Postgres. Statement jobs run in-process with back-dated
 * postings, so the shared sandbox clock is never advanced.
 */
import { randomUUID } from 'crypto';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { istDate } from '../../banking/common/money';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { adminCall, call, creditCardWithOutstanding, key, newCustomer, TestCustomer, useIntApp } from '../../../test-support/int-harness';
import { addMonthsDate } from './card-rules';
import { CardStatementsService } from './card-statements.service';
import { CardsComingUp } from './cards.jobs';
import { CardsService } from './cards.service';
import { AuditService } from '../../customer-identity/audit/audit.service';

jest.setTimeout(120_000);
const ctx = useIntApp();
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

async function debitOf(c: TestCustomer) {
  const r = await call(ctx, c.id, 'GET', '/cards');
  expect(r.status).toBe(200);
  return r.body.find((x: { kind: string }) => x.kind === 'DEBIT');
}
const buy = (c: TestCustomer, cardId: string, body: Record<string, unknown>, k = key()) =>
  call(ctx, c.id, 'POST', `/cards/${cardId}/simulate-purchase`, { merchant: 'Sandbox Grocers', amountPaise: 10_000, channel: 'POS', international: false, ...body }, { 'idempotency-key': k });

async function unactivatedCustomer() {
  const tag = randomUUID().replace(/-/g, '').slice(0, 12);
  return ctx.prisma.customer.create({
    data: { authIdentityId: `it-${tag}`, email: `it-${tag}@test.nexus.local`, mobile: `8${String(parseInt(tag.slice(0, 9), 16) % 1e9).padStart(9, '0')}`, firstName: 'Nact', lastName: `T${tag.slice(0, 4)}` },
  });
}

describe('starting state, list, detail, auth', () => {
  it('a newly activated customer has exactly one Platinum debit card linked to savings', async () => {
    const c = await newCustomer(ctx, 'Start');
    const r = await call(ctx, c.id, 'GET', '/cards');
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({
      kind: 'DEBIT',
      product: 'PLATINUM_DEBIT',
      productName: 'Platinum Debit Card',
      status: 'ACTIVE',
      network: 'SANDBOX',
      panLast4: expect.stringMatching(/^\d{4}$/),
      expiry: expect.stringMatching(/^\d{2}\/\d{2}$/),
      linkedAccount: { id: c.accountId, type: 'SAVINGS', accountNumberMasked: `XXXX XXXX ${c.accountNumber.slice(-4)}` },
      credit: null,
    });
    expect(JSON.stringify(r.body)).not.toMatch(/\d{16}/);
    const audit = await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c.id, action: 'CARD_ISSUED' } });
    expect(audit?.metadata).toMatchObject({ reason: 'ACCOUNT_OPENED', kind: 'DEBIT' });
    expect(await ctx.prisma.application.count({ where: { customerId: c.id } })).toBe(0);
  });

  it('GET /cards/:id returns CardDetail with controls, max limits and usage', async () => {
    const c = await newCustomer(ctx, 'Detail');
    const d = await debitOf(c);
    const r = await call(ctx, c.id, 'GET', `/cards/${d.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      pinSetAt: null,
      replacesCardId: null,
      replacesCardLast4: null,
      controls: {
        onlineEnabled: true,
        internationalEnabled: false,
        contactlessEnabled: true,
        limits: { atmPaise: 5_000_000, posPaise: 10_000_000, onlinePaise: 10_000_000, contactlessPaise: 1_000_000 },
        maxLimits: { atmPaise: 10_000_000, posPaise: 50_000_000, onlinePaise: 50_000_000, contactlessPaise: 5_000_000 },
        contactlessPerTxnCapPaise: 500_000,
      },
      usageToday: { atmPaise: 0, posPaise: 0, onlinePaise: 0, contactlessPaise: 0 },
    });
  });

  it('not-owned and unknown ids are the same 404; a non-UUID is 400; not-activated is 403', async () => {
    const a = await newCustomer(ctx, 'Own');
    const b = await newCustomer(ctx, 'Other');
    const d = await debitOf(a);
    const notOwned = await call(ctx, b.id, 'GET', `/cards/${d.id}`);
    const unknown = await call(ctx, b.id, 'GET', `/cards/${UNKNOWN}`);
    expect(notOwned.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(notOwned.body).toEqual(unknown.body);
    for (const [m, p] of [
      ['POST', `/cards/${d.id}/lock`],
      ['PATCH', `/cards/${d.id}/controls`],
      ['GET', `/cards/${d.id}/activity`],
      ['GET', `/cards/${d.id}/transactions`],
      ['GET', `/cards/${d.id}/statements`],
    ] as const) {
      expect((await call(ctx, b.id, m, p, m === 'PATCH' ? {} : undefined)).status).toBe(404);
    }
    expect((await buy(b, d.id, {})).status).toBe(404);
    expect((await call(ctx, b.id, 'POST', `/cards/${d.id}/block`, { reason: 'LOST' }, { 'idempotency-key': key() })).status).toBe(404);
    expect((await call(ctx, b.id, 'POST', `/cards/${d.id}/pin/request`, undefined, { 'idempotency-key': key() })).status).toBe(404);
    expect((await call(ctx, a.id, 'GET', '/cards/not-a-uuid')).status).toBe(400);
    const n = await unactivatedCustomer();
    for (const p of ['/cards', '/cards/products', '/cards/demo-merchants', `/cards/${d.id}`]) expect((await call(ctx, n.id, 'GET', p)).status).toBe(403);
  });

  it('GET /cards/products and /cards/demo-merchants (static routes before :id)', async () => {
    const c = await newCustomer(ctx, 'Prod');
    const p = await call(ctx, c.id, 'GET', '/cards/products');
    expect(p.status).toBe(200);
    expect(p.body).toEqual([
      expect.objectContaining({ code: 'CC_SIGNATURE', name: 'Signature Credit Card', joiningFeePaise: 250_000, interestText: '3.5% p.m.', available: true }),
      expect.objectContaining({ name: 'Infinite Metal Card', joiningFeePaise: 1_000_000, available: false }),
    ]);
    const m = await call(ctx, c.id, 'GET', '/cards/demo-merchants');
    expect(m.body).toHaveLength(6);
    expect(m.body).toContainEqual({ name: 'Overseas Web Store', channel: 'ONLINE', international: true });
  });
});

describe('backfill and account.opened', () => {
  it('an extra CURRENT account gets a Business debit card; backfill issues exactly one per uncovered account, re-run none', async () => {
    const c = await newCustomer(ctx, 'Bfill');
    const opened = await call(ctx, c.id, 'POST', '/banking/accounts', { type: 'CURRENT' }, { 'idempotency-key': key() });
    expect(opened.status).toBe(201);
    const cards = (await call(ctx, c.id, 'GET', '/cards')).body;
    expect(cards.map((x: { product: string }) => x.product).sort()).toEqual(['BUSINESS_DEBIT', 'PLATINUM_DEBIT']);

    // Simulate a pre-Module-03 account: remove its card's active marker by deleting the card fixture-style.
    const c2 = await newCustomer(ctx, 'Bfill2');
    await ctx.prisma.card.deleteMany({ where: { customerId: c2.id } });
    const svc = ctx.app.get(CardsService);
    expect(await svc.backfill(c2.id)).toBe(1);
    expect(await svc.backfill(c2.id)).toBe(0);
    expect(await ctx.prisma.card.count({ where: { customerId: c2.id } })).toBe(1);
    const audit = await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c2.id, action: 'CARD_ISSUED' }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ reason: 'BACKFILL' });
    // GET /cards self-heals too
    await ctx.prisma.card.deleteMany({ where: { customerId: c2.id } });
    expect((await call(ctx, c2.id, 'GET', '/cards')).body).toHaveLength(1);
  });
});

describe('lock / unlock / controls', () => {
  it('lock → unlock with INVALID_STATE on repeats; audited and notified', async () => {
    const c = await newCustomer(ctx, 'Lock');
    const d = await debitOf(c);
    const l = await call(ctx, c.id, 'POST', `/cards/${d.id}/lock`);
    expect(l.status).toBe(200);
    expect(l.body.status).toBe('LOCKED');
    expect((await call(ctx, c.id, 'POST', `/cards/${d.id}/lock`)).body).toMatchObject({ code: 'INVALID_STATE' });
    const u = await call(ctx, c.id, 'POST', `/cards/${d.id}/unlock`);
    expect(u.body.status).toBe('ACTIVE');
    const again = await call(ctx, c.id, 'POST', `/cards/${d.id}/unlock`);
    expect(again.status).toBe(422);
    expect(again.body.code).toBe('INVALID_STATE');
    const actions = (await ctx.prisma.auditLogEntry.findMany({ where: { customerId: c.id, action: { in: ['CARD_LOCKED', 'CARD_UNLOCKED'] } } })).map((a) => a.action);
    expect(actions.sort()).toEqual(['CARD_LOCKED', 'CARD_UNLOCKED']);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'CARD_LOCKED' } })).toBe(1);
  });

  it('PATCH controls: toggles and limits apply (also while LOCKED); 422 LIMIT_OUT_OF_RANGE / LIMIT_STEP; audit has before/after', async () => {
    const c = await newCustomer(ctx, 'Ctrl');
    const d = await debitOf(c);
    await call(ctx, c.id, 'POST', `/cards/${d.id}/lock`);
    const r = await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { internationalEnabled: true, limits: { atmPaise: 0, onlinePaise: 20_000_000 } });
    expect(r.status).toBe(200);
    expect(r.body.controls).toMatchObject({ internationalEnabled: true, limits: { atmPaise: 0, onlinePaise: 20_000_000, posPaise: 10_000_000 } });
    expect((await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { limits: { atmPaise: 10_100_000 } })).body.code).toBe('LIMIT_OUT_OF_RANGE');
    expect((await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { limits: { posPaise: 150_000 } })).body.code).toBe('LIMIT_STEP');
    expect((await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { limits: { posPaise: 'x' } })).status).toBe(400);
    const a = await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c.id, action: 'CARD_CONTROLS_CHANGED' } });
    expect(a?.metadata).toMatchObject({ before: { internationalEnabled: false, atmPaise: 5_000_000 }, after: { internationalEnabled: true, atmPaise: 0 } });
  });

  it('credit card: ATM ≠ 0 → ATM_NOT_SUPPORTED; max = credit limit; blocked card → INVALID_STATE', async () => {
    const c = await newCustomer(ctx, 'CCtl');
    const { card } = await creditCardWithOutstanding(ctx, c.id, 0n); // limit ₹3,00,000
    expect((await call(ctx, c.id, 'PATCH', `/cards/${card.id}/controls`, { limits: { atmPaise: 100_000 } })).body.code).toBe('ATM_NOT_SUPPORTED');
    expect((await call(ctx, c.id, 'PATCH', `/cards/${card.id}/controls`, { limits: { posPaise: 30_100_000 } })).body.code).toBe('LIMIT_OUT_OF_RANGE');
    const ok = await call(ctx, c.id, 'PATCH', `/cards/${card.id}/controls`, { limits: { posPaise: 30_000_000 } });
    expect(ok.body.controls.maxLimits).toEqual({ atmPaise: 0, posPaise: 30_000_000, onlinePaise: 30_000_000, contactlessPaise: 30_000_000 });
    await call(ctx, c.id, 'POST', `/cards/${card.id}/block`, { reason: 'DAMAGED' }, { 'idempotency-key': key() });
    expect((await call(ctx, c.id, 'PATCH', `/cards/${card.id}/controls`, { onlineEnabled: false })).body.code).toBe('INVALID_STATE');
  });
});

describe('block & replace', () => {
  it('blocks, issues a replacement with copied controls on the same account, carries usage; idempotent; INVALID_STATE on a blocked card', async () => {
    const c = await newCustomer(ctx, 'Block');
    const d = await debitOf(c);
    await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { internationalEnabled: true, limits: { posPaise: 2_000_000 } });
    expect((await buy(c, d.id, { amountPaise: 1_500_000 })).body.status).toBe('APPROVED');

    const k = key();
    const r = await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'LOST' }, { 'idempotency-key': k });
    expect(r.status).toBe(200);
    expect(r.body.blockedCardId).toBe(d.id);
    const rep = r.body.replacement;
    expect(rep).toMatchObject({ status: 'ACTIVE', kind: 'DEBIT', replacesCardId: d.id, replacesCardLast4: d.panLast4, linkedAccount: { id: c.accountId } });
    expect(rep.panLast4).not.toBe(d.panLast4);
    expect(rep.controls).toMatchObject({ internationalEnabled: true, limits: { posPaise: 2_000_000 } });
    expect(rep.usageToday.posPaise).toBe(1_500_000);
    // usage carried: 6,000 more on POS exceeds the ₹20,000 limit across old + new card
    expect((await buy(c, rep.id, { amountPaise: 600_000 })).body.declineCode).toBe('DAILY_LIMIT_EXCEEDED');

    const replay = await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'LOST' }, { 'idempotency-key': k });
    expect(replay.body).toEqual(r.body);
    expect(await ctx.prisma.card.count({ where: { customerId: c.id } })).toBe(2);
    const again = await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'LOST' }, { 'idempotency-key': key() });
    expect(again.status).toBe(422);
    expect(again.body.code).toBe('INVALID_STATE');
    expect((await call(ctx, c.id, 'GET', '/cards')).body.map((x: { id: string }) => x.id)).toEqual([rep.id]);
    expect((await call(ctx, c.id, 'GET', '/cards?includeBlocked=true')).body).toHaveLength(2);
    const old = await ctx.prisma.card.findUniqueOrThrow({ where: { id: d.id } });
    expect(old).toMatchObject({ status: 'BLOCKED', blockReason: 'LOST', activeDebitForAccountId: null });
    expect(await ctx.prisma.notification.findFirst({ where: { customerId: c.id, kind: 'CARD_BLOCKED' } })).toMatchObject({ title: `Card ••${d.panLast4} blocked. New card ••${rep.panLast4} issued` });
    expect((await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'BROKEN' }, { 'idempotency-key': key() })).status).toBe(400);
    expect((await call(ctx, c.id, 'POST', `/cards/${rep.id}/block`, { reason: 'LOST' })).status).toBe(400); // key required
  });
});

describe('change PIN (ProductAction + OTP)', () => {
  it('request → confirm sets pinSetAt; the PIN is never stored; a PIN typo does not consume the OTP', async () => {
    const c = await newCustomer(ctx, 'Pin');
    const d = await debitOf(c);
    const req = await call(ctx, c.id, 'POST', `/cards/${d.id}/pin/request`, undefined, { 'idempotency-key': key() });
    expect(req.status).toBe(201);
    expect(req.body).toMatchObject({ actionId: expect.any(String), status: 'AWAITING_OTP', devOtp: expect.stringMatching(/^\d{6}$/) });
    const confirm = (body: Record<string, unknown>) => call(ctx, c.id, 'POST', `/product-actions/${req.body.actionId}/confirm`, body, { 'idempotency-key': key() });

    const bad = await confirm({ otp: req.body.devOtp, newPin: '1234', confirmPin: '1234' });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('PIN_INVALID');
    expect((await confirm({ otp: req.body.devOtp, newPin: '2580', confirmPin: '2581' })).body.code).toBe('PIN_MISMATCH');
    const wrongOtp = await confirm({ otp: req.body.devOtp === '000000' ? '111111' : '000000', newPin: '2580', confirmPin: '2580' });
    expect(wrongOtp.body).toMatchObject({ code: 'OTP_INVALID', attemptsLeft: 2 });

    const ok = await confirm({ otp: req.body.devOtp, newPin: '2580', confirmPin: '2580' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ actionId: req.body.actionId, kind: 'CARD_PIN_CHANGE', status: 'DONE', failureCode: null, result: { pinSetAt: expect.any(String) } });
    expect((await call(ctx, c.id, 'GET', `/cards/${d.id}`)).body.pinSetAt).toBe(ok.body.result.pinSetAt);

    const action = await ctx.prisma.productAction.findUniqueOrThrow({ where: { id: req.body.actionId } });
    const audits = await ctx.prisma.auditLogEntry.findMany({ where: { customerId: c.id } });
    expect(JSON.stringify([action, audits])).not.toContain('2580');
    expect(audits.filter((a) => a.action === 'CARD_PIN_CHANGED')).toHaveLength(1);
  });

  it('[B4] two simultaneous confirms with the right OTP → identical bodies, one change, one audit; later confirm returns stored body', async () => {
    const c = await newCustomer(ctx, 'PinB4');
    const d = await debitOf(c);
    const req = await call(ctx, c.id, 'POST', `/cards/${d.id}/pin/request`, undefined, { 'idempotency-key': key() });
    const body = { otp: req.body.devOtp, newPin: '1357', confirmPin: '1357' };
    const [a, b] = await Promise.all([
      call(ctx, c.id, 'POST', `/product-actions/${req.body.actionId}/confirm`, body, { 'idempotency-key': key() }),
      call(ctx, c.id, 'POST', `/product-actions/${req.body.actionId}/confirm`, body, { 'idempotency-key': key() }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body).toEqual(b.body);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'CARD_PIN_CHANGED' } })).toBe(1);
    const later = await call(ctx, c.id, 'POST', `/product-actions/${req.body.actionId}/confirm`, { otp: '999999', newPin: '1357', confirmPin: '1357' }, { 'idempotency-key': key() });
    expect(later.body).toEqual(a.body);
  });

  it('INVALID_STATE unless ACTIVE (request); card locked after request → confirm FAILED INVALID_STATE', async () => {
    const c = await newCustomer(ctx, 'PinSt');
    const d = await debitOf(c);
    const req = await call(ctx, c.id, 'POST', `/cards/${d.id}/pin/request`, undefined, { 'idempotency-key': key() });
    await call(ctx, c.id, 'POST', `/cards/${d.id}/lock`);
    expect((await call(ctx, c.id, 'POST', `/cards/${d.id}/pin/request`, undefined, { 'idempotency-key': key() })).body.code).toBe('INVALID_STATE');
    const r = await call(ctx, c.id, 'POST', `/product-actions/${req.body.actionId}/confirm`, { otp: req.body.devOtp, newPin: '1357', confirmPin: '1357' }, { 'idempotency-key': key() });
    expect(r.body).toMatchObject({ status: 'FAILED', failureCode: 'INVALID_STATE', result: null });
  });
});

describe('simulate purchase', () => {
  it('approved debit purchase posts CARD_PURCHASE to CARD_SETTLEMENT, drops the balance; idempotent', async () => {
    const c = await newCustomer(ctx, 'Buy');
    const d = await debitOf(c);
    const before = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    const k = key();
    const r = await buy(c, d.id, { merchant: 'Demo Electronics', channel: 'ONLINE', amountPaise: 250_000 }, k);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'APPROVED', declineCode: null, declineText: null, amountPaise: 250_000, reference: expect.stringMatching(/^NXB/), availableAfterPaise: Number(before) - 250_000 });
    expect((await buy(c, d.id, { merchant: 'Demo Electronics', channel: 'ONLINE', amountPaise: 250_000 }, k)).body).toEqual(r.body);
    const t = await ctx.prisma.cardTransaction.findUniqueOrThrow({ where: { id: r.body.transactionId } });
    const entry = await ctx.prisma.journalEntry.findUniqueOrThrow({ where: { id: t.journalEntryId! }, include: { postings: true } });
    const settlement = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.CARD_SETTLEMENT);
    expect(entry.type).toBe('CARD_PURCHASE');
    expect(Object.fromEntries(entry.postings.map((p) => [p.accountId, [p.amountPaise, p.narration]]))).toMatchObject({
      [c.accountId]: [-250_000n, `Card ••${d.panLast4} · Demo Electronics`],
      [settlement]: [250_000n, expect.any(String)],
    });
    expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise).toBe(before - 250_000n);
    expect(await ctx.prisma.cardTransaction.count({ where: { cardId: d.id } })).toBe(1);
  });

  it('declines with each code, writes a DECLINED row, notification and audit, moves no money', async () => {
    const c = await newCustomer(ctx, 'Decl');
    const d = await debitOf(c);
    const bal = async () => (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    const start = await bal();
    const expectDecline = async (body: Record<string, unknown>, code: string) => {
      const r = await buy(c, d.id, body);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ status: 'DECLINED', declineCode: code, declineText: expect.any(String), reference: null, availableAfterPaise: null });
    };
    await expectDecline({ channel: 'ONLINE', international: true }, 'INTERNATIONAL_DISABLED');
    await expectDecline({ channel: 'CONTACTLESS', amountPaise: 500_100 }, 'CONTACTLESS_TXN_CAP');
    await expectDecline({ channel: 'ATM', amountPaise: 5_000_100 }, 'DAILY_LIMIT_EXCEEDED');
    await call(ctx, c.id, 'PATCH', `/cards/${d.id}/controls`, { onlineEnabled: false, limits: { posPaise: 50_000_000 } });
    await expectDecline({ channel: 'ONLINE', international: true }, 'CHANNEL_DISABLED');
    await expectDecline({ channel: 'POS', amountPaise: 20_000_000 }, 'INSUFFICIENT_FUNDS'); // savings holds ₹1,00,000
    await call(ctx, c.id, 'POST', `/cards/${d.id}/lock`);
    await expectDecline({ channel: 'ONLINE' }, 'CARD_LOCKED');
    expect(await bal()).toBe(start);
    expect(await ctx.prisma.cardTransaction.count({ where: { cardId: d.id, status: 'DECLINED' } })).toBe(6);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'CARD_TXN_DECLINED' } })).toBe(6);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'CARD_PURCHASE_SIMULATED' } })).toBe(6);
    const blocked = await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'STOLEN' }, { 'idempotency-key': key() });
    expect(blocked.status).toBe(200);
    await expectDecline({}, 'CARD_BLOCKED');
  });

  it('credit card: ATM_NOT_SUPPORTED; CREDIT_LIMIT_EXCEEDED; approved purchase reduces available credit', async () => {
    const c = await newCustomer(ctx, 'CBuy');
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 29_000_000n); // ₹2,90,000 of ₹3,00,000 used
    expect((await buy(c, card.id, { channel: 'ATM' })).body.declineCode).toBe('ATM_NOT_SUPPORTED');
    expect((await buy(c, card.id, { amountPaise: 1_000_100 })).body.declineCode).toBe('CREDIT_LIMIT_EXCEEDED');
    const ok = await buy(c, card.id, { amountPaise: 1_000_000 });
    expect(ok.body).toMatchObject({ status: 'APPROVED', availableAfterPaise: 0 });
    expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: account.id } })).balancePaise).toBe(-30_000_000n);
  });

  it('400 on invalid bodies (merchant length, amount range, channel)', async () => {
    const c = await newCustomer(ctx, 'Bad');
    const d = await debitOf(c);
    for (const body of [{ merchant: 'X' }, { amountPaise: 99 }, { amountPaise: 100_000_001 }, { channel: 'MOTO' }]) expect((await buy(c, d.id, body)).status).toBe(400);
  });

  it('two simultaneous purchases that together exceed the daily limit → one DECLINED DAILY_LIMIT_EXCEEDED (card row lock)', async () => {
    const c = await newCustomer(ctx, 'Race');
    const d = await debitOf(c);
    const [a, b] = await Promise.all([buy(c, d.id, { channel: 'ATM', amountPaise: 3_000_000 }), buy(c, d.id, { channel: 'ATM', amountPaise: 3_000_000 })]);
    expect([a.body.status, b.body.status].sort()).toEqual(['APPROVED', 'DECLINED']);
    expect([a.body.declineCode, b.body.declineCode]).toContain('DAILY_LIMIT_EXCEEDED');
  });
});

describe('transactions and activity', () => {
  it('/transactions lists this card’s authorisations; /activity merges fee, purchases (once) and bill payments across replacement', async () => {
    const c = await newCustomer(ctx, 'Act');
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 0n);
    const ledger = ctx.app.get(LedgerService);
    const fees = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.FEES);
    await ledger.post({ type: 'FEE', description: 'Joining fee · Signature Credit Card', lines: [{ accountId: account.id, amountPaise: -250_000n, narration: 'Joining fee · Signature Credit Card' }, { accountId: fees, amountPaise: 250_000n, narration: 'fee' }] });
    expect((await buy(c, card.id, { merchant: 'Test Café', amountPaise: 40_000 })).body.status).toBe('APPROVED');
    expect((await buy(c, card.id, { channel: 'ATM' })).body.status).toBe('DECLINED');
    const blocked = await call(ctx, c.id, 'POST', `/cards/${card.id}/block`, { reason: 'DAMAGED' }, { 'idempotency-key': key() });
    const rep = blocked.body.replacement;
    expect((await buy(c, rep.id, { merchant: 'Demo Electronics', channel: 'ONLINE', amountPaise: 60_000 })).body.status).toBe('APPROVED');
    const pay = await call(ctx, c.id, 'POST', '/banking/payments', { kind: 'CARD_BILL', fromAccountId: c.accountId, cardId: rep.id, amountPaise: 100_000 }, { 'idempotency-key': key() });
    expect((await call(ctx, c.id, 'POST', `/banking/payments/${pay.body.paymentId}/confirm`, { otp: pay.body.devOtp }, { 'idempotency-key': key() })).body.status).toBe('SUCCESS');

    const tx = await call(ctx, c.id, 'GET', `/cards/${card.id}/transactions?page=1&pageSize=10`);
    expect(tx.body.total).toBe(2);
    expect(tx.body.items[0]).toMatchObject({ status: 'DECLINED', declineCode: 'ATM_NOT_SUPPORTED', declineText: expect.any(String) });

    const act = await call(ctx, c.id, 'GET', `/cards/${rep.id}/activity`);
    expect(act.status).toBe(200);
    expect(act.body.total).toBe(5);
    const kinds = act.body.items.map((i: { kind: string }) => i.kind);
    expect(kinds.sort()).toEqual(['DECLINED', 'FEE', 'PAYMENT', 'PURCHASE', 'PURCHASE']);
    expect(act.body.items.find((i: { kind: string }) => i.kind === 'FEE')).toMatchObject({ amountPaise: -250_000, status: 'POSTED', description: 'Joining fee · Signature Credit Card' });
    expect(act.body.items.find((i: { kind: string }) => i.kind === 'PAYMENT')).toMatchObject({ amountPaise: 100_000, status: 'POSTED' });
    expect(act.body.items[0].kind).toBe('PAYMENT'); // newest first
    const page2 = await call(ctx, c.id, 'GET', `/cards/${rep.id}/activity?page=2&pageSize=2`);
    expect(page2.body.items).toHaveLength(2);
  });
});

describe('credit card applications and admin approval', () => {
  const apply = (c: TestCustomer, body: Record<string, unknown> = {}, k = key()) =>
    call(ctx, c.id, 'POST', '/cards/applications', { productCode: 'CC_SIGNATURE', employmentType: 'SALARIED', monthlyIncomePaise: 8_000_000, consent: true, ...body }, { 'idempotency-key': k });

  it('apply → SUBMITTED summary (no reviewer fields); idempotent; APPLICATION_OPEN; CONSENT_REQUIRED; PRODUCT_UNAVAILABLE', async () => {
    const c = await newCustomer(ctx, 'Apply');
    expect((await apply(c, { consent: false })).body.code).toBe('CONSENT_REQUIRED');
    expect((await apply(c, { productCode: 'CC_INFINITE_METAL' })).body.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await apply(c, { monthlyIncomePaise: 99_999 })).status).toBe(400);
    const k = key();
    const r = await apply(c, {}, k);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ type: 'CREDIT_CARD', productCode: 'CC_SIGNATURE', productName: 'Signature Credit Card', status: 'SUBMITTED', reference: expect.stringMatching(/^NXC-CC-\d{4}-\d{5}$/), cardId: null, customerMessage: null });
    expect(r.body).not.toHaveProperty('recommendation');
    expect((await apply(c, {}, k)).body).toEqual(r.body);
    expect((await apply(c)).body.code).toBe('APPLICATION_OPEN');
    const row = await ctx.prisma.application.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(row.recommendedLimitPaise).toBe(24_000_000n); // 3 × ₹80,000
    expect((await call(ctx, c.id, 'GET', `/applications/${r.body.id}`)).body.id).toBe(r.body.id);
  });

  it('two simultaneous applications → one APPLICATION_OPEN (advisory lock)', async () => {
    const c = await newCustomer(ctx, 'ApRace');
    const [a, b] = await Promise.all([apply(c), apply(c)]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
  });

  it('admin approve issues the card with the limit and ₹2,500 joining fee; CARD_EXISTS on a second application; LIMIT_* validated', async () => {
    const c = await newCustomer(ctx, 'Appr');
    const app = (await apply(c)).body;
    const approve = (body: Record<string, unknown>) => adminCall(ctx, 'Karan Malhotra', 'POST', `/admin/applications/${app.id}/approve`, body, { 'idempotency-key': key() });
    expect((await approve({ note: 'ok fine', creditLimitPaise: 2_500_000 })).body.code).toBe('LIMIT_OUT_OF_RANGE');
    expect((await approve({ note: 'ok fine', creditLimitPaise: 3_500_000 })).body.code).toBe('LIMIT_STEP');
    const ok = await approve({ note: 'Good profile', creditLimitPaise: 20_000_000 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvedLimitPaise: 20_000_000, cardId: expect.any(String) });
    const card = await ctx.prisma.card.findUniqueOrThrow({ where: { id: ok.body.cardId } });
    expect(card).toMatchObject({ kind: 'CREDIT', product: 'SIGNATURE_CREDIT', applicationId: app.id, atmLimitPaise: 0n, posLimitPaise: 10_000_000n });
    const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: card.accountId } });
    expect(acct).toMatchObject({ type: 'CREDIT_CARD', overdraftLimitPaise: 20_000_000n, balancePaise: -250_000n });
    expect(acct.accountNumber).toMatch(/^CC-\d{8}$/);
    const summary = (await call(ctx, c.id, 'GET', `/cards/${card.id}`)).body;
    expect(summary.credit).toMatchObject({ limitPaise: 20_000_000, availablePaise: 19_750_000, outstandingPaise: 250_000, toPayPaise: 0, minimumDuePaise: null, dueDate: null, overdue: false });
    expect(await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c.id, action: 'CARD_ISSUED', actorType: 'SYSTEM' }, orderBy: { createdAt: 'desc' } })).toMatchObject({ metadata: expect.objectContaining({ reason: 'APPLICATION' }) });
    expect((await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c.id, action: 'APPLICATION_APPROVED' } }))?.metadata).toMatchObject({ adminId: 'adm-karan-malhotra', role: 'CREDIT_MANAGER', creditLimitPaise: 20_000_000 });
    expect((await apply(c)).body.code).toBe('CARD_EXISTS');
  });

  it('decline → customerMessage, then REAPPLY_TOO_SOON', async () => {
    const c = await newCustomer(ctx, 'Decl');
    const app = (await apply(c)).body;
    const d = await adminCall(ctx, 'Karan Malhotra', 'POST', `/admin/applications/${app.id}/decline`, { note: 'Not now' }, { 'idempotency-key': key() });
    expect(d.status).toBe(200);
    const mine = await call(ctx, c.id, 'GET', `/applications/${app.id}`);
    expect(mine.body).toMatchObject({ status: 'DECLINED', customerMessage: expect.stringContaining('30 days') });
    expect((await apply(c)).body.code).toBe('REAPPLY_TOO_SOON');
  });

  it('CARD_EXISTS at approval when the customer got a credit card meanwhile', async () => {
    const c = await newCustomer(ctx, 'Exist');
    const app = (await apply(c)).body;
    await creditCardWithOutstanding(ctx, c.id, 0n);
    const r = await adminCall(ctx, 'Karan Malhotra', 'POST', `/admin/applications/${app.id}/approve`, { note: 'try it' }, { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('CARD_EXISTS');
  });
});

describe('statements, overdue, coming-up (jobs run in-process)', () => {
  const today = () => istDate(ctx.app.get(SandboxClock).now());
  /** A credit card opened 3 months ago with postings at the given IST instants. */
  async function backdatedCard(c: TestCustomer, postings: Array<{ at: string; paise: bigint }>) {
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 0n);
    const threeMonthsAgo = `${addMonthsDate(`${today().slice(0, 7)}-01`, -3)}T00:00:00+05:30`;
    await ctx.prisma.account.update({ where: { id: account.id }, data: { openedAt: new Date(threeMonthsAgo) } });
    const settlement = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.CARD_SETTLEMENT);
    for (const p of postings) {
      await ctx.app.get(LedgerService).post({
        type: 'CARD_PURCHASE',
        description: 'Sandbox Grocers',
        valueDate: new Date(p.at),
        lines: [
          { accountId: account.id, amountPaise: -p.paise, narration: 'Sandbox Grocers' },
          { accountId: settlement, amountPaise: p.paise, narration: 'Card purchase' },
        ],
      });
    }
    return { card, account };
  }

  it('one statement per month with balance, IST boundaries, zero months skipped, idempotent; overdue notified once; to-pay', async () => {
    const c = await newCustomer(ctx, 'Stmt');
    const m3 = addMonthsDate(`${today().slice(0, 7)}-01`, -3); // month M-3: no postings → no statement
    const m2 = addMonthsDate(m3, 1);
    const m1 = addMonthsDate(m3, 2);
    const lastOfM2 = addMonthsDate(m1, 0); // 1st of M-1
    const { card, account } = await backdatedCard(c, [
      { at: `${m2.slice(0, 8)}05T10:00:00+05:30`, paise: 1_000_000n },
      { at: new Date(Date.parse(`${lastOfM2}T00:00:00+05:30`) - 60_000).toISOString(), paise: 100_000n }, // 23:59 IST last day of M-2
      { at: `${lastOfM2}T00:00:00+05:30`, paise: 5_000_000n }, // 00:00 IST 1st of M-1 → next period
    ]);
    const svc = ctx.app.get(CardStatementsService);
    await svc.generateStatements();
    await svc.generateStatements();
    const rows = await ctx.prisma.cardStatement.findMany({ where: { creditAccountId: account.id }, orderBy: { periodStart: 'asc' } });
    expect(rows.map((r) => r.periodStart.toISOString().slice(0, 10))).toEqual([m2, m1]);
    expect(rows[0]).toMatchObject({ statementBalancePaise: 1_100_000n, minimumDuePaise: 55_000n });
    expect(rows[1]).toMatchObject({ statementBalancePaise: 6_100_000n, minimumDuePaise: 305_000n });
    expect(rows[1].dueDate.toISOString().slice(0, 10)).toBe(`${addMonthsDate(m1, 1).slice(0, 8)}20`);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'CARD_STATEMENT' } })).toBe(2);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'CARD_STATEMENT_GENERATED' } })).toBe(2);

    // M-2's statement is due on the 20th of M-1 (past) and unpaid → overdue, once across two runs
    await svc.flagOverdue();
    await svc.flagOverdue();
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'CARD_OVERDUE' } })).toBe(1);
    const od = await ctx.prisma.auditLogEntry.findFirst({ where: { customerId: c.id, action: 'CARD_OVERDUE' } });
    expect(od?.metadata).toMatchObject({ statementId: rows[0].id, minimumDuePaise: 55_000, paidSincePaise: 0 });

    const list = await call(ctx, c.id, 'GET', `/cards/${card.id}/statements`);
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({ id: rows[1].id, statementBalancePaise: 6_100_000, paidSincePaise: 0 });
    expect(list.body[1].status).toBe('OVERDUE');

    // pay ₹10,000 → to pay = 61,000 − 10,000
    const pay = await call(ctx, c.id, 'POST', '/banking/payments', { kind: 'CARD_BILL', fromAccountId: c.accountId, cardId: card.id, amountPaise: 1_000_000 }, { 'idempotency-key': key() });
    await call(ctx, c.id, 'POST', `/banking/payments/${pay.body.paymentId}/confirm`, { otp: pay.body.devOtp }, { 'idempotency-key': key() });
    const detail = (await call(ctx, c.id, 'GET', `/cards/${card.id}`)).body;
    expect(detail.credit).toMatchObject({ toPayPaise: 5_100_000, minimumDuePaise: 305_000, outstandingPaise: 5_100_000 });
    const items = await ctx.app.get(CardsComingUp).comingUp(c.id, today(), addMonthsDate(today(), 2));
    const due = rows[1].dueDate.toISOString().slice(0, 10);
    // D3: a past-due bill with toPay > 0 stays visible, clamped to the window start (like EMI / RD items).
    expect(items).toEqual([{ kind: 'CARD_BILL', title: `Signature Credit Card ••${card.panLast4}`, amountPaise: 5_100_000, date: due >= today() ? due : today(), autoPay: false, cardId: card.id, loanId: null, depositId: null }]);

    const pdf = await fetch(`${ctx.base}/cards/${card.id}/statements/${rows[0].id}.pdf`, { headers: { cookie: `nexus_session=${c.id}` } });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    expect((await call(ctx, c.id, 'GET', `/cards/${card.id}/statements/${UNKNOWN}.pdf`)).status).toBe(404);
  });

  it('a debit card has no statements', async () => {
    const c = await newCustomer(ctx, 'NoSt');
    const d = await debitOf(c);
    expect((await call(ctx, c.id, 'GET', `/cards/${d.id}/statements`)).body).toEqual([]);
  });
});

describe('ADR-0037 audit atomicity', () => {
  function failAuditFor(action: string) {
    const audit = ctx.app.get(AuditService);
    const real = audit.write.bind(audit);
    return jest.spyOn(audit, 'write').mockImplementation((input, tx) => {
      if (input.action === action) throw new Error('audit down');
      return real(input, tx);
    });
  }

  it('card block: a failing audit write leaves the card ACTIVE with no replacement', async () => {
    const c = await newCustomer(ctx, 'Catm');
    const d = await debitOf(c);
    const spy = failAuditFor('CARD_BLOCKED');
    try {
      expect((await call(ctx, c.id, 'POST', `/cards/${d.id}/block`, { reason: 'LOST' }, { 'idempotency-key': key() })).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect((await ctx.prisma.card.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('ACTIVE');
    expect(await ctx.prisma.card.count({ where: { customerId: c.id } })).toBe(1);
  });

  it('card purchase: a failing audit write leaves no card transaction and no money movement', async () => {
    const c = await newCustomer(ctx, 'Patm');
    const d = await debitOf(c);
    const before = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    const spy = failAuditFor('CARD_PURCHASE_SIMULATED');
    try {
      expect((await buy(c, d.id, {})).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await ctx.prisma.cardTransaction.count({ where: { cardId: d.id } })).toBe(0);
    expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise).toBe(before);
  });
});

describe('D3: overdue card bills stay in Coming up', () => {
  const today = () => istDate(ctx.app.get(SandboxClock).now());
  it('a past-due bill with toPay > 0 is shown dated the window start, autoPay false', async () => {
    const c = await newCustomer(ctx, 'Dovr');
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 2_000_000n);
    const d = (offset: number) => new Date(`${addMonthsDate(`${today().slice(0, 7)}-01`, offset)}T00:00:00Z`);
    await ctx.prisma.cardStatement.create({
      data: {
        creditAccountId: account.id,
        periodStart: d(-2),
        periodEnd: new Date(d(-1).getTime() - 86_400_000),
        statementDate: d(-1),
        dueDate: new Date(d(-1).getTime() + 19 * 86_400_000), // 20th of last month: long past
        statementBalancePaise: 2_000_000n,
        minimumDuePaise: 100_000n,
      },
    });
    const from = today();
    const items = await ctx.app.get(CardsComingUp).comingUp(c.id, from, addMonthsDate(from, 1));
    expect(items).toEqual([
      { kind: 'CARD_BILL', title: `Signature Credit Card ••${card.panLast4}`, amountPaise: 2_000_000, date: from, autoPay: false, cardId: card.id, loanId: null, depositId: null },
    ]);
  });
});

describe('N4: card application age uses the approved KYC only (same rule as loans)', () => {
  const apply = (c: TestCustomer) =>
    call(ctx, c.id, 'POST', '/cards/applications', { productCode: 'CC_SIGNATURE', employmentType: 'SALARIED', monthlyIncomePaise: 8_000_000, consent: true }, { 'idempotency-key': key() });

  it('a customer whose only KYC submission is not approved has age 0 and a DECLINE recommendation', async () => {
    const c = await newCustomer(ctx, 'Nkyc');
    await ctx.prisma.kycSubmission.create({ data: { customerId: c.id, step: 'review', personalInfo: { dob: '1990-01-01' }, address: {}, documents: {}, status: 'PENDING_REVIEW' } });
    const r = await apply(c);
    expect(r.status).toBe(201);
    const row = await ctx.prisma.application.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(row.ageYears).toBe(0);
    expect(row.recommendation).toBe('DECLINE');
    expect(row.recommendationReasons).toContain('AGE_LT_21');
  });

  it('an approved KYC submission supplies the age', async () => {
    const c = await newCustomer(ctx, 'Nkyc2');
    await ctx.prisma.kycSubmission.create({ data: { customerId: c.id, step: 'review', personalInfo: { dob: '1990-01-01' }, address: {}, documents: {}, status: 'APPROVED' } });
    const row = await ctx.prisma.application.findUniqueOrThrow({ where: { id: (await apply(c)).body.id } });
    expect(row.ageYears).toBeGreaterThanOrEqual(35);
  });
});

describe('N3: overdueNotifiedAt uses the sandbox clock', () => {
  it('flagOverdue stamps the (stubbed) sandbox time, not wall-clock time', async () => {
    const c = await newCustomer(ctx, 'Nclk');
    const { account } = await creditCardWithOutstanding(ctx, c.id, 2_000_000n);
    const clock = ctx.app.get(SandboxClock);
    const fake = new Date(Date.now() + 3 * 86_400_000);
    const spy = jest.spyOn(clock, 'now').mockReturnValue(fake);
    try {
      const t = istDate(fake).slice(0, 7);
      const s = await ctx.prisma.cardStatement.create({
        data: {
          creditAccountId: account.id,
          periodStart: new Date(`${addMonthsDate(`${t}-01`, -2)}T00:00:00Z`),
          periodEnd: new Date(`${addMonthsDate(`${t}-01`, -1)}T00:00:00Z`),
          statementDate: new Date(`${addMonthsDate(`${t}-01`, -1)}T00:00:00Z`),
          dueDate: new Date(`${addMonthsDate(`${t}-01`, -1).slice(0, 8)}20T00:00:00Z`),
          statementBalancePaise: 2_000_000n,
          minimumDuePaise: 100_000n,
        },
      });
      await ctx.app.get(CardStatementsService).flagOverdue();
      expect((await ctx.prisma.cardStatement.findUniqueOrThrow({ where: { id: s.id } })).overdueNotifiedAt?.getTime()).toBe(fake.getTime());
    } finally {
      spy.mockRestore();
    }
  });
});
