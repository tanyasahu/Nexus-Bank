/**
 * CARD_BILL payment kind (cards-loans-deposits technical-design §5.2 "Card
 * bill", §9.3) and [B3] concurrent card-bill payments, through the HTTP layer
 * against the real DB. Cards are created as fixtures: the card services are
 * Module 03 Phase B.
 */
import { randomUUID } from 'crypto';
import {
  call,
  creditCardWithOutstanding,
  debitCard,
  key,
  newCustomer,
  productLedgerAccount,
  TestCustomer,
  useIntApp,
} from '../../../test-support/int-harness';

jest.setTimeout(90_000);
const ctx = useIntApp();

const bill = (c: TestCustomer, cardId: string, amountPaise: number, fromAccountId = c.accountId) => ({
  kind: 'CARD_BILL',
  fromAccountId,
  cardId,
  amountPaise,
});

async function createBill(c: TestCustomer, cardId: string, amountPaise: number) {
  const r = await call(ctx, c.id, 'POST', '/banking/payments', bill(c, cardId, amountPaise), { 'idempotency-key': key() });
  expect(r.status).toBe(201);
  return r.body as { paymentId: string; status: string; devOtp: string; otpExpiresAt: string };
}

const confirm = (c: TestCustomer, p: { paymentId: string; devOtp: string }) =>
  call(ctx, c.id, 'POST', `/banking/payments/${p.paymentId}/confirm`, { otp: p.devOtp }, { 'idempotency-key': key() });

async function reconciles(accountId: string) {
  const [a, sum] = await Promise.all([
    ctx.prisma.account.findUniqueOrThrow({ where: { id: accountId } }),
    ctx.prisma.ledgerPosting.aggregate({ _sum: { amountPaise: true }, where: { accountId } }),
  ]);
  expect(sum._sum.amountPaise ?? 0n).toBe(a.balancePaise);
  return a.balancePaise;
}

describe('POST /banking/payments/quote { kind: CARD_BILL }', () => {
  it('quotes as an INTERNAL own transfer with no fee, payee "Signature Credit Card ••<last4>"', async () => {
    const c = await newCustomer(ctx, 'Qua');
    const { card } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n, '5521');
    const r = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, card.id, 400_000));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ mode: 'INTERNAL', amountPaise: 400_000, feePaise: 0, totalPaise: 400_000, payeeName: 'Signature Credit Card ••5521', warnings: [] });
  });

  it('accepts a card in any status (a blocked card’s replacement shares the account)', async () => {
    const c = await newCustomer(ctx, 'Blk');
    const { card } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n);
    await ctx.prisma.card.update({ where: { id: card.id }, data: { status: 'BLOCKED', blockReason: 'LOST', blockedAt: new Date() } });
    const r = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, card.id, 100_000));
    expect(r.status).toBe(200);
  });
});

describe('POST /banking/payments { kind: CARD_BILL } + confirm', () => {
  it('pays the card: SUCCESS at once, CARD_BILL journal, narrations, card balance up, not counted in the daily limit', async () => {
    const c = await newCustomer(ctx, 'Pay');
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n, '5521');
    const usedBefore = (await call(ctx, c.id, 'GET', '/banking/limits')).body.usedTodayPaise;

    const p = await createBill(c, card.id, 600_000);
    expect(p).toMatchObject({ status: 'AWAITING_OTP', devOtp: expect.stringMatching(/^\d{6}$/) });
    const done = await confirm(c, p);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ paymentId: p.paymentId, kind: 'CARD_BILL', status: 'SUCCESS', mode: 'INTERNAL', feePaise: 0, amountPaise: 600_000, payeeName: 'Signature Credit Card ••5521', utr: null });

    const row = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: p.paymentId } });
    expect(row).toMatchObject({ cardId: card.id, toAccountId: account.id, beneficiaryId: null, category: 'Credit card bill' });
    const entry = await ctx.prisma.journalEntry.findUniqueOrThrow({ where: { id: row.journalEntryId! }, include: { postings: true } });
    expect(entry).toMatchObject({ type: 'CARD_BILL', description: 'Card bill · ••5521', category: 'Credit card bill' });
    const byAccount = Object.fromEntries(entry.postings.map((x) => [x.accountId, { amountPaise: x.amountPaise, narration: x.narration }]));
    expect(byAccount).toEqual({
      [c.accountId]: { amountPaise: -600_000n, narration: 'Card bill · ••5521' },
      [account.id]: { amountPaise: 600_000n, narration: 'Payment received — thank you' },
    });

    expect(await reconciles(account.id)).toBe(-400_000n);
    const usedAfter = (await call(ctx, c.id, 'GET', '/banking/limits')).body.usedTodayPaise;
    expect(usedAfter).toBe(usedBefore);
  });

  it('refuses more than the outstanding amount with 422 CARD_OVERPAYMENT (quote and create)', async () => {
    const c = await newCustomer(ctx, 'Ovr');
    const { card } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n);
    for (const [method, path, headers] of [
      ['POST', '/banking/payments/quote', {}],
      ['POST', '/banking/payments', { 'idempotency-key': key() }],
    ] as const) {
      const r = await call(ctx, c.id, method, path, bill(c, card.id, 1_000_001), headers);
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'CARD_OVERPAYMENT' });
    }
  });

  it('refuses a debit card with 422 CARD_NOT_CREDIT', async () => {
    const c = await newCustomer(ctx, 'Deb');
    const d = await debitCard(ctx, c.id, c.accountId);
    const r = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, d.id, 10_000));
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ code: 'CARD_NOT_CREDIT' });
  });

  it('refuses more than the source account holds with 422 INSUFFICIENT_FUNDS', async () => {
    const c = await newCustomer(ctx, 'Poor');
    const { card } = await creditCardWithOutstanding(ctx, c.id, 20_000_000n); // ₹2,00,000 owed; savings holds ₹1,00,000
    const r = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, card.id, 15_000_000));
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
  });

  it('an unknown card and another customer’s card both → 404 with the same body', async () => {
    const c = await newCustomer(ctx, 'Own');
    const other = await newCustomer(ctx, 'Oth');
    const { card: theirs } = await creditCardWithOutstanding(ctx, other.id, 1_000_000n);
    const unknown = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, randomUUID(), 10_000));
    const notOwned = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, theirs.id, 10_000));
    expect(unknown.status).toBe(404);
    expect(notOwned.status).toBe(404);
    expect(notOwned.body).toEqual(unknown.body);
  });

  it('[B2] a card or deposit ledger account as the source → 422 ACCOUNT_NOT_ELIGIBLE; another customer’s account → 404', async () => {
    const c = await newCustomer(ctx, 'Src');
    const other = await newCustomer(ctx, 'Sro');
    const { card, account: cardAccount } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n);
    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    for (const from of [cardAccount.id, dep.id]) {
      const r = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, card.id, 10_000, from));
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'ACCOUNT_NOT_ELIGIBLE' });
    }
    const theirs = await call(ctx, c.id, 'POST', '/banking/payments/quote', bill(c, card.id, 10_000, other.accountId));
    expect(theirs.status).toBe(404);
  });

  it('validates the DTO: cardId required for CARD_BILL, rejected otherwise, and must be a UUID', async () => {
    const c = await newCustomer(ctx, 'Dto');
    const missing = await call(ctx, c.id, 'POST', '/banking/payments/quote', { kind: 'CARD_BILL', fromAccountId: c.accountId, amountPaise: 10_000 });
    expect(missing.status).toBe(400);
    const notUuid = await call(ctx, c.id, 'POST', '/banking/payments/quote', { kind: 'CARD_BILL', fromAccountId: c.accountId, cardId: 'nope', amountPaise: 10_000 });
    expect(notUuid.status).toBe(400);
    const extra = await call(ctx, c.id, 'POST', '/banking/payments/quote', { kind: 'UPI', fromAccountId: c.accountId, upiId: 'shop.test@okaxis', cardId: randomUUID(), amountPaise: 10_000 });
    expect(extra.status).toBe(400);
  });
});

describe('[B3] Concurrent CARD_BILL payments', () => {
  // Repeated: depending on timing the early check or the ledger invariant refuses the loser; both must hold.
  it.each([1, 2, 3, 4, 5])('run %i: two ₹6,000 bills on ₹10,000 outstanding, confirmed together: exactly one SUCCESS, one FAILED CARD_OVERPAYMENT', async () => {
    const c = await newCustomer(ctx, 'Race');
    const { card, account } = await creditCardWithOutstanding(ctx, c.id, 1_000_000n);
    const savingsBefore = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    // Both pass the early (friendly) check at create time.
    const a = await createBill(c, card.id, 600_000);
    const b = await createBill(c, card.id, 600_000);

    const results = await Promise.all([confirm(c, a), confirm(c, b)]);
    results.forEach((r) => expect(r.status).toBe(200));
    const statuses = results.map((r) => `${r.body.status}:${r.body.failureCode ?? ''}`).sort();
    expect(statuses).toEqual(['FAILED:CARD_OVERPAYMENT', 'SUCCESS:']);

    expect(await reconciles(account.id)).toBe(-400_000n);
    expect(await reconciles(c.accountId)).toBe(savingsBefore - 600_000n);
    const journals = await ctx.prisma.journalEntry.findMany({
      where: { type: 'CARD_BILL', postings: { some: { accountId: account.id } } },
      include: { postings: true },
    });
    expect(journals).toHaveLength(1);
    expect(journals[0].postings.reduce((s, x) => s + x.amountPaise, 0n)).toBe(0n);
  });
});
