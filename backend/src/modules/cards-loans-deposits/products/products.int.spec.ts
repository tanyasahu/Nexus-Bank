/**
 * GET /products/summary and /products/sandbox-score (cards-loans-deposits TD §5.1).
 */
import { JournalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { ActivationService } from '../../customer-identity/activation/activation.service';
import { adminCall, call, creditCardWithOutstanding, key, newCustomer, useIntApp } from '../../../test-support/int-harness';
import { sandboxScore, SANDBOX_SCORE_NOTE } from '../applications/recommendation';

jest.setTimeout(240_000);
const ctx = useIntApp();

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

/** Activated customer whose sandbox score is >= 800 (so a PL approves), with a DOB on file. */
async function highScoreCustomer() {
  let id = randomUUID();
  while (sandboxScore(id) < 800) id = randomUUID();
  const tag = id.replace(/-/g, '').slice(0, 12);
  await ctx.prisma.customer.create({
    data: {
      id,
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `5${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: 'Prod',
      lastName: `Test${tag.slice(0, 6)}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'APPROVED',
    },
  });
  await ctx.prisma.kycSubmission.create({ data: { customerId: id, step: 'review', personalInfo: { dob: '1990-01-01' }, address: {}, documents: {}, status: 'APPROVED' } });
  await ctx.app.get(ActivationService).recompute(id);
  const a = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: id, isPrimary: true } });
  return { id, accountId: a.id };
}

describe('GET /products/summary', () => {
  it('activated customer with no products: zeros and empty lists', async () => {
    const c = await newCustomer(ctx);
    const r = await call(ctx, c.id, 'GET', '/products/summary');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      cards: { debitCount: 1, creditCount: 0 },
      creditCard: null,
      loans: [],
      deposits: { fixedCount: 0, recurringCount: 0, principalInvestedPaise: 0, interestEarnedPaise: 0, maturityValuePaise: 0, averageRateBps: 0, nextMaturityDate: null },
      comingUp: [],
    });
  });

  it('reflects a loan, a credit card and a deposit', async () => {
    const c = await highScoreCustomer();
    const { card } = await creditCardWithOutstanding(ctx, c.id, 500_000n, '6612');
    await topUp(c.accountId, 20_000_000n);
    const created = await call(ctx, c.id, 'POST', '/deposits', { fundingAccountId: c.accountId, product: 'REGULAR_FD', amountPaise: 10_000_000, tenureMonths: 12, tenureDays: 0 }, { 'idempotency-key': key() });
    expect(created.status).toBe(201);
    const done = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/confirm`, { otp: created.body.devOtp }, { 'idempotency-key': key() });
    expect(done.body.status).toBe('DONE');

    const loan = await call(
      ctx,
      c.id,
      'POST',
      '/loans/applications',
      { productCode: 'PL', amountPaise: 60_000_000, tenureMonths: 36, purpose: 'Home renovation', employmentType: 'SALARIED', monthlyIncomePaise: 20_000_000, disbursalAccountId: c.accountId, consent: true },
      { 'idempotency-key': key() },
    );
    expect(loan.status).toBe(201);
    const ap = await adminCall(ctx, 'Karan Malhotra', 'POST', `/admin/applications/${loan.body.id}/approve`, { note: 'Looks fine' }, { 'idempotency-key': key() });
    expect(ap.status).toBe(200);

    const r = await call(ctx, c.id, 'GET', '/products/summary');
    expect(r.status).toBe(200);
    expect(r.body.cards).toEqual({ debitCount: 1, creditCount: 1 });
    expect(r.body.creditCard).toMatchObject({ cardId: card.id, panLast4: '6612', holderName: 'IT TEST', expiry: '08/30', toPayPaise: 0, payByDate: null, overdue: false });
    expect(r.body.loans).toHaveLength(1);
    expect(r.body.loans[0]).toMatchObject({ loanId: ap.body.loanId, productName: expect.any(String), rateBps: expect.any(Number), principalPaise: 60_000_000, paidPercent: 0, nextEmiPaise: expect.any(Number), overdue: false });
    expect(r.body.loans[0].nextEmiDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.body.deposits).toMatchObject({ fixedCount: 1, recurringCount: 0, principalInvestedPaise: 10_000_000 });
    expect(r.body.deposits.maturityValuePaise).toBeGreaterThan(10_000_000);
    expect(r.body.deposits.nextMaturityDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Array.isArray(r.body.comingUp)).toBe(true);
    expect(r.body.comingUp.every((i: { kind: string }) => i.kind !== 'SCHEDULED')).toBe(true);
  });

  it('403 for a customer who is not activated', async () => {
    const id = randomUUID();
    const tag = id.replace(/-/g, '').slice(0, 12);
    await ctx.prisma.customer.create({
      data: { id, authIdentityId: `it-${tag}`, email: `it-${tag}@test.nexus.local`, mobile: `6${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`, firstName: 'Na', lastName: `Test${tag.slice(0, 4)}` },
    });
    for (const p of ['/products/summary', '/products/sandbox-score']) expect((await call(ctx, id, 'GET', p)).status).toBe(403);
  });
});

describe('GET /products/sandbox-score', () => {
  it('is deterministic per customer and labelled "Sandbox score"', async () => {
    const c = await newCustomer(ctx);
    const a = await call(ctx, c.id, 'GET', '/products/sandbox-score');
    const b = await call(ctx, c.id, 'GET', '/products/sandbox-score');
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ score: sandboxScore(c.id), label: 'Sandbox score', note: SANDBOX_SCORE_NOTE });
    expect(b.body).toEqual(a.body);
  });
});
