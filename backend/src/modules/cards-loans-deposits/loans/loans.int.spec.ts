/**
 * Loans + shared applications + product actions through the HTTP layer
 * against the real DB (cards-loans-deposits TD §5.3–5.6, §6 job 2, §13
 * "Integration", [B2] [B4] [B5]). The sandbox clock is never advanced here
 * (it is shared through the DB with parallel suites); instead instalment due
 * dates are moved onto "today" as fixtures.
 */
import { JournalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { adminCall, call, key, productLedgerAccount, useIntApp } from '../../../test-support/int-harness';
import { ActivationService } from '../../customer-identity/activation/activation.service';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { istDate } from '../../banking/common/money';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { sandboxScore } from '../applications/recommendation';
import { amortise, dateOnly } from './loan-math';
import { LoansJobs } from './loans.jobs';
import { AuditService } from '../../customer-identity/audit/audit.service';

jest.setTimeout(240_000);
const ctx = useIntApp();
const KARAN = 'Karan Malhotra'; // Credit Manager: loans.approve + cards.approve
const NEHA = 'Neha Kulkarni'; // Compliance Officer: neither

interface Cust {
  id: string;
  accountId: string;
}

/** An activated customer whose id hashes into [minScore, maxScore] (ADR-0022 test fixture rule). */
async function customer(opts: { minScore?: number; maxScore?: number; dob?: string | null; activate?: boolean } = {}): Promise<Cust> {
  const { minScore = 650, maxScore = 850, dob = '1990-01-01', activate = true } = opts;
  let id = randomUUID();
  while (sandboxScore(id) < minScore || sandboxScore(id) > maxScore) id = randomUUID();
  const tag = id.replace(/-/g, '').slice(0, 12);
  await ctx.prisma.customer.create({
    data: {
      id,
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `7${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: 'Loan',
      lastName: `Test${tag.slice(0, 6)}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'APPROVED',
    },
  });
  if (dob) {
    await ctx.prisma.kycSubmission.create({
      data: { customerId: id, step: 'review', personalInfo: { dob }, address: {}, documents: {}, status: 'APPROVED' },
    });
  }
  if (!activate) return { id, accountId: '' };
  await ctx.app.get(ActivationService).recompute(id);
  const a = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: id, isPrimary: true } });
  return { id, accountId: a.id };
}

const today = () => istDate(ctx.app.get(SandboxClock).now());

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

async function drain(accountId: string) {
  const a = await ctx.prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  if (a.balancePaise <= 0n) return;
  const sink = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.EXTERNAL);
  await ctx.app.get(LedgerService).post({
    type: JournalType.SAMPLE,
    description: 'Test drain',
    lines: [
      { accountId, amountPaise: -a.balancePaise, narration: 'Test drain' },
      { accountId: sink, amountPaise: a.balancePaise, narration: 'Test drain' },
    ],
  });
}

const applyBody = (c: Cust, o: Record<string, unknown> = {}) => ({
  productCode: 'PL',
  amountPaise: 60_000_000,
  tenureMonths: 36,
  purpose: 'Home renovation',
  employmentType: 'SALARIED',
  monthlyIncomePaise: 20_000_000,
  disbursalAccountId: c.accountId,
  consent: true,
  ...o,
});

async function apply(c: Cust, o: Record<string, unknown> = {}) {
  const r = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, o), { 'idempotency-key': key() });
  expect(r.status).toBe(201);
  return r.body;
}

const approve = (id: string, admin = KARAN, k = key(), body: Record<string, unknown> = { note: 'Looks fine' }) =>
  adminCall(ctx, admin, 'POST', `/admin/applications/${id}/approve`, body, { 'idempotency-key': k });

/** Score ≥ 800 customer with an approved ₹6,00,000 / 10.49% / 36m PL. */
async function activeLoan() {
  const c = await customer({ minScore: 800 });
  const app = await apply(c);
  const r = await approve(app.id);
  expect(r.status).toBe(200);
  return { c, app: r.body, loanId: r.body.loanId as string };
}

/** Move the loan so that EMI 1 is due today (disbursed one month ago). */
async function makeEmi1DueToday(loanId: string) {
  const t = dateOnly(today());
  const disb = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, t.getUTCDate()));
  await ctx.prisma.loan.update({ where: { id: loanId }, data: { disbursedOn: disb } });
  const rows = await ctx.prisma.loanInstalment.findMany({ where: { loanId }, orderBy: { seq: 'asc' } });
  for (const r of rows) {
    await ctx.prisma.loanInstalment.update({
      where: { id: r.id },
      data: { dueDate: new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + r.seq - 1, t.getUTCDate())) },
    });
  }
}

const confirm = (c: Cust, actionId: string, otp: string) =>
  call(ctx, c.id, 'POST', `/product-actions/${actionId}/confirm`, { otp }, { 'idempotency-key': key() });

async function reconcile(accountId: string) {
  const [a, s] = await Promise.all([
    ctx.prisma.account.findUniqueOrThrow({ where: { id: accountId } }),
    ctx.prisma.ledgerPosting.aggregate({ _sum: { amountPaise: true }, where: { accountId } }),
  ]);
  expect(s._sum.amountPaise ?? 0n).toBe(a.balancePaise);
}

/** Net LOAN_FUNDING movement over this loan's journals = −outstanding principal (TD §13). */
async function fundingNetForLoan(loanId: string) {
  const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
  const reps = await ctx.prisma.loanRepayment.findMany({ where: { loanId, status: 'SUCCESS' } });
  const funding = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.LOAN_FUNDING);
  const s = await ctx.prisma.ledgerPosting.aggregate({
    _sum: { amountPaise: true },
    where: { accountId: funding, journalEntryId: { in: [loan.disbursalJournalId, ...reps.map((r) => r.journalEntryId!)] } },
  });
  for (const j of [loan.disbursalJournalId, ...reps.map((r) => r.journalEntryId!)]) {
    const sum = await ctx.prisma.ledgerPosting.aggregate({ _sum: { amountPaise: true }, where: { journalEntryId: j } });
    expect(sum._sum.amountPaise).toBe(0n);
  }
  expect(s._sum.amountPaise ?? 0n).toBe(-loan.outstandingPrincipalPaise);
}

// ------------------------------------------------------------------ catalogue & calculators

describe('GET /loans/products', () => {
  it('returns the four products with the design texts', async () => {
    const c = await customer();
    const r = await call(ctx, c.id, 'GET', '/loans/products');
    expect(r.status).toBe(200);
    expect(r.body.map((p: { code: string }) => p.code)).toEqual(['PL', 'HL', 'VL', 'ED']);
    expect(r.body[0]).toEqual({
      code: 'PL',
      name: 'Personal Loan',
      tagline: 'For weddings, travel, renovation or emergencies',
      rateFromBps: 1049,
      maxAmountPaise: 400_000_000,
      minAmountPaise: 5_000_000,
      minTenureMonths: 12,
      maxTenureMonths: 72,
      processingFee: { kind: 'PERCENT', bps: 100, amountPaise: null },
      feeText: 'Up to 1%',
      tenureText: '12–72 months',
    });
    expect(r.body[2]).toMatchObject({ feeText: '₹4,999', processingFee: { kind: 'FLAT', amountPaise: 499_900 } });
  });

  it('403 for a customer who is not activated', async () => {
    const c = await customer({ activate: false });
    for (const path of ['/loans/products', '/loans', '/applications', '/loans/pre-approved']) {
      expect((await call(ctx, c.id, 'GET', path)).status).toBe(403);
    }
  });
});

describe('GET /loans/emi', () => {
  it('₹6,00,000 at 10.49% for 36 months: EMI ₹19,499, interest ₹1,01,948.71, 12-row preview', async () => {
    const c = await customer();
    const r = await call(ctx, c.id, 'GET', '/loans/emi?amountPaise=60000000&tenureMonths=36&rateBps=1049');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ emiPaise: 1_949_900, totalInterestPaise: 10_194_871, totalPayablePaise: 70_194_871 });
    expect(r.body.schedulePreview).toHaveLength(12);
    expect(r.body.schedulePreview[0]).toEqual({ seq: 1, emiPaise: 1_949_900, principalPaise: 1_425_400, interestPaise: 524_500, closingPrincipalPaise: 58_574_600 });
  });

  it('400 for missing or invalid parameters', async () => {
    const c = await customer();
    expect((await call(ctx, c.id, 'GET', '/loans/emi?amountPaise=abc&tenureMonths=36&rateBps=1049')).status).toBe(400);
    expect((await call(ctx, c.id, 'GET', '/loans/emi?amountPaise=100000&tenureMonths=0&rateBps=1049')).status).toBe(400);
  });
});

describe('GET /loans/eligibility', () => {
  it('uses the score-priced rate and the customer’s existing EMIs', async () => {
    const { c } = await activeLoan(); // existing EMI ₹19,499
    const r = await call(ctx, c.id, 'GET', '/loans/eligibility?productCode=PL&monthlyIncomePaise=20000000&tenureMonths=36');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sandboxScore: sandboxScore(c.id), offeredRateBps: 1049, existingEmiPaise: 1_949_900, maxEmiPaise: 10_000_000 - 1_949_900, productMaxAmountPaise: 400_000_000 });
    expect(r.body.maxEligibleAmountPaise).toBeGreaterThan(0);
  });

  it('422 TENURE_OUT_OF_RANGE; 400 for an unknown product', async () => {
    const c = await customer();
    const t = await call(ctx, c.id, 'GET', '/loans/eligibility?productCode=PL&monthlyIncomePaise=20000000&tenureMonths=90');
    expect(t.status).toBe(422);
    expect(t.body.code).toBe('TENURE_OUT_OF_RANGE');
    expect((await call(ctx, c.id, 'GET', '/loans/eligibility?productCode=XX&monthlyIncomePaise=1&tenureMonths=12')).status).toBe(400);
  });
});

// ------------------------------------------------------------------ apply + applications

describe('POST /loans/applications', () => {
  it('submits with fixed rate/EMI/fee, NXL reference, recommendation stored but never shown to the customer', async () => {
    const c = await customer({ minScore: 800 });
    const body = await apply(c);
    expect(body).toMatchObject({
      type: 'LOAN',
      channel: 'STANDARD',
      productCode: 'PL',
      productName: 'Personal Loan',
      amountPaise: 60_000_000,
      tenureMonths: 36,
      rateBps: 1049,
      emiPaise: 1_949_900,
      status: 'SUBMITTED',
      customerMessage: null,
      loanId: null,
      timeline: [{ status: 'SUBMITTED', at: expect.any(String) }],
    });
    const d = today();
    expect(body.reference).toMatch(new RegExp(`^NXL-PL-${d.slice(2, 4)}${d.slice(5, 7)}-\\d{5}$`));
    expect(body).not.toHaveProperty('recommendation');
    expect(body).not.toHaveProperty('sandboxScore');
    const row = await ctx.prisma.application.findUniqueOrThrow({ where: { id: body.id } });
    expect(row).toMatchObject({ recommendation: 'APPROVE', processingFeePaise: 600_000n, foirBps: 975, ageYears: expect.any(Number) });
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'APPLICATION_SUBMITTED' } })).toBe(1);
  });

  it('records DECLINE for a customer with no DOB (age 0)', async () => {
    const c = await customer({ dob: null, minScore: 800 });
    const b = await apply(c);
    expect(await ctx.prisma.application.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ recommendation: 'DECLINE', ageYears: 0 });
  });

  it('a repeated Idempotency-Key executes once', async () => {
    const c = await customer();
    const k = key();
    const a = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c), { 'idempotency-key': k });
    const b = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c), { 'idempotency-key': k });
    expect(b.body).toEqual(a.body);
    expect(await ctx.prisma.application.count({ where: { customerId: c.id } })).toBe(1);
  });

  it.each([
    [{ amountPaise: 4_999_900 }, 'AMOUNT_OUT_OF_RANGE'],
    [{ amountPaise: 60_000_050 }, 'AMOUNT_OUT_OF_RANGE'],
    [{ tenureMonths: 73 }, 'TENURE_OUT_OF_RANGE'],
    [{ consent: false }, 'CONSENT_REQUIRED'],
  ])('422 for %o → %s', async (o, code) => {
    const c = await customer();
    const r = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, o), { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe(code);
  });

  it('[B2] disbursal account: own DEPOSIT/CREDIT_CARD ledger account → 422 ACCOUNT_NOT_ELIGIBLE; another customer’s → 404', async () => {
    const c = await customer();
    const other = await customer();
    for (const type of ['DEPOSIT', 'CREDIT_CARD'] as const) {
      const acc = await productLedgerAccount(ctx, c.id, type);
      const r = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, { disbursalAccountId: acc.id }), { 'idempotency-key': key() });
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('ACCOUNT_NOT_ELIGIBLE');
    }
    const r = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, { disbursalAccountId: other.accountId }), { 'idempotency-key': key() });
    expect(r.status).toBe(404);
  });

  it('one open application per product (APPLICATION_OPEN), even for two simultaneous submissions', async () => {
    const c = await customer();
    const [a, b] = await Promise.all([
      call(ctx, c.id, 'POST', '/loans/applications', applyBody(c), { 'idempotency-key': key() }),
      call(ctx, c.id, 'POST', '/loans/applications', applyBody(c), { 'idempotency-key': key() }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    expect([a.body.code, b.body.code]).toContain('APPLICATION_OPEN');
    // another product is fine
    await apply(c, { productCode: 'VL', amountPaise: 10_000_000, tenureMonths: 24 });
  });

  it('REAPPLY_TOO_SOON within 30 days of a decline; the customer sees the standard text', async () => {
    const c = await customer();
    const a = await apply(c);
    const d = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.id}/decline`, { note: 'Income unclear' }, { 'idempotency-key': key() });
    expect(d.status).toBe(200);
    const mine = await call(ctx, c.id, 'GET', `/applications/${a.id}`);
    expect(mine.body).toMatchObject({
      status: 'DECLINED',
      customerMessage: 'We couldn’t approve this application right now. You can apply again after 30 days.',
      timeline: [{ status: 'SUBMITTED' }, { status: 'UNDER_REVIEW' }, { status: 'DECLINED' }],
    });
    expect(mine.body).not.toHaveProperty('decisionNote');
    const r = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c), { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('REAPPLY_TOO_SOON');
  });
});

describe('GET /applications, GET /applications/:id', () => {
  it('lists newest first; unknown and not-owned ids are the same 404', async () => {
    const c = await customer();
    const a1 = await apply(c);
    const a2 = await apply(c, { productCode: 'ED', amountPaise: 10_000_000, tenureMonths: 60 });
    const l = await call(ctx, c.id, 'GET', '/applications');
    expect(l.status).toBe(200);
    expect(l.body.map((x: { id: string }) => x.id)).toEqual([a2.id, a1.id]);
    const other = await customer();
    const notOwned = await call(ctx, other.id, 'GET', `/applications/${a1.id}`);
    const unknown = await call(ctx, other.id, 'GET', `/applications/${randomUUID()}`);
    expect(notOwned.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(notOwned.body).toEqual(unknown.body);
    expect((await call(ctx, c.id, 'GET', '/applications/not-a-uuid')).status).toBe(400);
  });
});

// ------------------------------------------------------------------ admin review

describe('Admin application review (TD §5.6, [B1] scoping)', () => {
  it('list: Karan sees LOAN items, oldest first, with reviewer fields and counts; Neha gets 403', async () => {
    const c = await customer({ minScore: 800 });
    const a = await apply(c);
    const r = await adminCall(ctx, KARAN, 'GET', '/admin/applications?type=LOAN&pageSize=100');
    expect(r.status).toBe(200);
    expect(r.body.counts).toEqual({ submitted: expect.any(Number), underReview: expect.any(Number), approvedToday: expect.any(Number), declinedToday: expect.any(Number) });
    // Other suites add applications concurrently, so check order/type here and the fields via GET :id.
    const times = r.body.items.map((x: { submittedAt: string }) => x.submittedAt);
    expect([...times].sort()).toEqual(times);
    expect(r.body.items.every((x: { type: string; status: string }) => x.type === 'LOAN' && ['SUBMITTED', 'UNDER_REVIEW'].includes(x.status))).toBe(true);
    const one = await adminCall(ctx, KARAN, 'GET', `/admin/applications/${a.id}`);
    expect(one.body).toMatchObject({
      id: a.id,
      customer: { id: c.id, name: expect.stringContaining('Loan'), customerNumber: expect.any(String) },
      sandboxScore: sandboxScore(c.id),
      recommendation: 'APPROVE',
      recommendationReasons: ['SCORE_GE_750', 'FOIR_LE_50'],
      foirBps: 975,
      employmentType: 'SALARIED',
      monthlyIncomePaise: 20_000_000,
      decidedBy: null,
      disbursalAccountMasked: expect.stringMatching(/^XXXX XXXX \d{4}$/),
    });
    const neha = await adminCall(ctx, NEHA, 'GET', '/admin/applications');
    expect(neha.status).toBe(403);
    expect(neha.body.code).toBe('PERMISSION_DENIED');
    expect((await adminCall(ctx, 'Nobody Here', 'GET', '/admin/applications')).body.code).toBe('ADMIN_UNKNOWN');
  });

  it('a role with only cards.approve sees no LOAN items, 403 for ?type=LOAN, 404 for a LOAN id', async () => {
    const tag = randomUUID().slice(0, 8);
    await ctx.prisma.adminRole.create({ data: { code: `IT_CARDS_${tag}`, name: 'It cards only', permissions: ['cards.approve'] } });
    const u = await ctx.prisma.adminUser.create({ data: { id: `adm-it-cards-${tag}`, name: `It Cards ${tag}`, loginKey: `it cards ${tag}`, roleCode: `IT_CARDS_${tag}` } });
    const c = await customer();
    const a = await apply(c);
    const list = await adminCall(ctx, u.id, 'GET', '/admin/applications?pageSize=100');
    expect(list.status).toBe(200);
    expect(list.body.items.every((x: { type: string }) => x.type === 'CREDIT_CARD')).toBe(true);
    expect((await adminCall(ctx, u.id, 'GET', '/admin/applications?type=LOAN')).status).toBe(403);
    expect((await adminCall(ctx, u.id, 'GET', `/admin/applications/${a.id}`)).status).toBe(404);
    expect((await approve(a.id, u.id)).status).toBe(404);
  });

  it('GET :id; start-review → UNDER_REVIEW (again → INVALID_STATE); unknown id 404', async () => {
    const c = await customer();
    const a = await apply(c);
    expect((await adminCall(ctx, KARAN, 'GET', `/admin/applications/${a.id}`)).body).toMatchObject({ id: a.id, status: 'SUBMITTED' });
    const s = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.id}/start-review`);
    expect(s.status).toBe(200);
    expect(s.body.status).toBe('UNDER_REVIEW');
    const again = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.id}/start-review`);
    expect(again.status).toBe(422);
    expect(again.body.code).toBe('INVALID_STATE');
    expect((await adminCall(ctx, KARAN, 'GET', `/admin/applications/${randomUUID()}`)).status).toBe(404);
    const audit = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { customerId: c.id, action: 'APPLICATION_REVIEW_STARTED' } });
    expect(audit).toMatchObject({ actorType: 'ADMIN', actorId: 'adm-karan-malhotra', metadata: expect.objectContaining({ adminId: 'adm-karan-malhotra', role: 'CREDIT_MANAGER' }) });
  });

  it('approve disburses in the same transaction: principal − fee credited, schedule stored, audits written', async () => {
    const c = await customer({ minScore: 800 });
    const before = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    const a = await apply(c);
    const r = await approve(a.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'DISBURSED', decidedBy: { id: 'adm-karan-malhotra', name: 'Karan Malhotra', role: 'CREDIT_MANAGER' }, decisionNote: 'Looks fine', overridden: false });
    expect(r.body.timeline.map((t: { status: string }) => t.status)).toEqual(['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED']);
    const after = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    expect(after - before).toBe(60_000_000n - 600_000n);
    const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: r.body.loanId } });
    expect(loan).toMatchObject({ principalPaise: 60_000_000n, emiPaise: 1_949_900n, processingFeePaise: 600_000n, outstandingPrincipalPaise: 60_000_000n, status: 'ACTIVE', preApproved: false });
    expect(loan.loanNumber).toMatch(/^LN\d{10}$/);
    const entry = await ctx.prisma.journalEntry.findUniqueOrThrow({ where: { id: loan.disbursalJournalId }, include: { postings: true } });
    expect(entry.type).toBe('LOAN_DISBURSAL');
    expect(entry.postings).toHaveLength(4);
    const inst = await ctx.prisma.loanInstalment.findMany({ where: { loanId: loan.id }, orderBy: { seq: 'asc' } });
    expect(inst).toHaveLength(36);
    expect(inst[35]).toMatchObject({ emiPaise: 1_948_371n, closingPrincipalPaise: 0n });
    await reconcile(c.accountId);
    await fundingNetForLoan(loan.id);
    const actions = (await ctx.prisma.auditLogEntry.findMany({ where: { customerId: c.id } })).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['APPLICATION_APPROVED', 'APPLICATION_STATUS_CHANGED', 'LOAN_DISBURSED']));
    const ap = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { customerId: c.id, action: 'APPLICATION_APPROVED' } });
    expect(ap).toMatchObject({ actorId: 'adm-karan-malhotra', metadata: expect.objectContaining({ role: 'CREDIT_MANAGER', note: 'Looks fine', recommendation: 'APPROVE', overridden: false }) });
    const kinds = (await ctx.prisma.notification.findMany({ where: { customerId: c.id } })).map((n) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['APPLICATION_SUBMITTED', 'APPLICATION_APPROVED', 'LOAN_DISBURSED']));
  });

  it('NOTE_REQUIRED; approving against a DECLINE recommendation is recorded as overridden', async () => {
    const c = await customer({ dob: null });
    const a = await apply(c);
    for (const note of [undefined, 'ok', 'x'.repeat(501)]) {
      const r = await approve(a.id, KARAN, key(), { note });
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('NOTE_REQUIRED');
    }
    const r = await approve(a.id, KARAN, key(), { note: 'Override: verified offline' });
    expect(r.body).toMatchObject({ status: 'DISBURSED', recommendation: 'DECLINE', overridden: true });
  });

  it('DISBURSAL_ACCOUNT_UNAVAILABLE when the account is no longer active', async () => {
    const c = await customer();
    const a = await apply(c);
    await ctx.prisma.account.update({ where: { id: c.accountId }, data: { status: 'CLOSED' } });
    const r = await approve(a.id);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('DISBURSAL_ACCOUNT_UNAVAILABLE');
    expect((await ctx.prisma.application.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('SUBMITTED');
  });

  it('idempotency is per admin: same admin + key replays; a decided application is INVALID_STATE for anyone else', async () => {
    const c = await customer();
    const a = await apply(c);
    const k = key();
    const first = await approve(a.id, KARAN, k);
    const replay = await approve(a.id, KARAN, k);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(await ctx.prisma.loan.count({ where: { applicationId: a.id } })).toBe(1);
    const fresh = await approve(a.id, KARAN, key());
    expect(fresh.status).toBe(422);
    expect(fresh.body.code).toBe('INVALID_STATE');
    const decline = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${a.id}/decline`, { note: 'too late' }, { 'idempotency-key': key() });
    expect(decline.body.code).toBe('INVALID_STATE');
  });

  it('two simultaneous approvals: exactly one succeeds and one loan is created', async () => {
    const c = await customer();
    const a = await apply(c);
    const [x, y] = await Promise.all([approve(a.id), approve(a.id)]);
    expect([x.status, y.status].sort()).toEqual([200, 422]);
    expect(await ctx.prisma.loan.count({ where: { applicationId: a.id } })).toBe(1);
  });
});

// ------------------------------------------------------------------ loan reads

describe('GET /loans, /loans/:id, /schedule, /repayments', () => {
  it('summary, detail and full amortisation schedule; 404 for others', async () => {
    const { c, loanId, app } = await activeLoan();
    const list = await call(ctx, c.id, 'GET', '/loans');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: loanId, productName: 'Personal Loan', paidPercent: 0, instalmentsPaid: 0, overdue: false, status: 'ACTIVE', emiPaise: 1_949_900, disbursedOn: today() });
    const d = await call(ctx, c.id, 'GET', `/loans/${loanId}`);
    expect(d.body).toMatchObject({ applicationReference: app.reference, processingFeePaise: 600_000, totalInterestPaise: 10_194_871, closeReason: null, repaymentAccount: { id: c.accountId } });
    const s = await call(ctx, c.id, 'GET', `/loans/${loanId}/schedule`);
    expect(s.body.rows).toHaveLength(36);
    expect(s.body.rows[0]).toMatchObject({ seq: 1, emiPaise: 1_949_900, interestPaise: 524_500, status: 'SCHEDULED' });
    expect(d.body.nextEmiDate).toBe(s.body.rows[0].dueDate);
    const rp = await call(ctx, c.id, 'GET', `/loans/${loanId}/repayments`);
    expect(rp.body).toEqual({ items: [], total: 0 });
    const other = await customer();
    for (const p of [`/loans/${loanId}`, `/loans/${loanId}/schedule`, `/loans/${loanId}/repayments`, `/loans/${loanId}/foreclosure-quote`, `/loans/${randomUUID()}`]) {
      expect((await call(ctx, other.id, 'GET', p)).status).toBe(404);
    }
  });
});

// ------------------------------------------------------------------ EMI collection job

describe('loans.collectDue (TD §6 job 2)', () => {
  it('collects a due EMI once per day, and a re-run is a no-op', async () => {
    const { c, loanId } = await activeLoan();
    await makeEmi1DueToday(loanId);
    const jobs = ctx.app.get(LoansJobs);
    await jobs.collectDue();
    await jobs.collectDue();
    const i1 = await ctx.prisma.loanInstalment.findFirstOrThrow({ where: { loanId, seq: 1 } });
    expect(i1.status).toBe('PAID');
    const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loan.outstandingPrincipalPaise).toBe(58_574_600n);
    const rp = await call(ctx, c.id, 'GET', `/loans/${loanId}/repayments`);
    expect(rp.body.total).toBe(1);
    expect(rp.body.items[0]).toMatchObject({ kind: 'EMI', status: 'SUCCESS', amountPaise: 1_949_900, reference: expect.stringMatching(/^NXB/) });
    expect((await call(ctx, c.id, 'GET', `/loans/${loanId}`)).body).toMatchObject({ instalmentsPaid: 1, paidPercent: 2 });
    await reconcile(c.accountId);
    await fundingNetForLoan(loanId);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'EMI_PAID' } })).toBe(1);
  });

  it('insufficient funds → FAILED attempt, OVERDUE, notified; not retried the same day; paid on retry next day', async () => {
    const { c, loanId } = await activeLoan();
    await makeEmi1DueToday(loanId);
    await drain(c.accountId);
    const jobs = ctx.app.get(LoansJobs);
    await jobs.collectDue();
    await jobs.collectDue();
    let i1 = await ctx.prisma.loanInstalment.findFirstOrThrow({ where: { loanId, seq: 1 } });
    expect(i1.status).toBe('OVERDUE');
    const rp = await call(ctx, c.id, 'GET', `/loans/${loanId}/repayments`);
    expect(rp.body.items).toEqual([expect.objectContaining({ status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS', reference: null })]);
    expect((await call(ctx, c.id, 'GET', '/loans')).body[0].overdue).toBe(true);
    const n = await ctx.prisma.notification.findFirstOrThrow({ where: { customerId: c.id, kind: 'EMI_FAILED' } });
    expect(n.title).toBe('EMI ₹19,499 didn’t go — we’ll retry tomorrow');
    // "Next day": yesterday's attempt.
    const y = new Date(dateOnly(today()).getTime() - 86_400_000);
    await ctx.prisma.loanInstalment.update({ where: { id: i1.id }, data: { lastAttemptOn: y } });
    await ctx.prisma.loanRepayment.updateMany({ where: { instalmentId: i1.id }, data: { attemptedOn: y } });
    await fund(c.accountId, 2_000_000n);
    await jobs.collectDue();
    i1 = await ctx.prisma.loanInstalment.findFirstOrThrow({ where: { loanId, seq: 1 } });
    expect(i1.status).toBe('PAID');
    expect((await call(ctx, c.id, 'GET', '/loans')).body[0].overdue).toBe(false);
  });

  it('the last EMI closes the loan as REPAID', async () => {
    const { c, loanId } = await activeLoan();
    // Mark 1..35 as paid (fixture) and put 36 due today.
    const rows = amortise(60_000_000n, 1049, 36);
    await ctx.prisma.loanInstalment.updateMany({ where: { loanId, seq: { lt: 36 } }, data: { status: 'PAID' } });
    await ctx.prisma.loanInstalment.updateMany({ where: { loanId, seq: 36 }, data: { dueDate: dateOnly(today()) } });
    await ctx.prisma.loan.update({ where: { id: loanId }, data: { outstandingPrincipalPaise: rows[35].openingPrincipalPaise } });
    await ctx.app.get(LoansJobs).collectDue();
    const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loan).toMatchObject({ status: 'CLOSED', closeReason: 'REPAID', outstandingPrincipalPaise: 0n });
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'LOAN_CLOSED' } })).toBe(1);
  });

  it('coming-up: the next EMI appears in the overview with autoPay and loanId', async () => {
    const { c, loanId } = await activeLoan();
    await makeEmi1DueToday(loanId);
    const o = await call(ctx, c.id, 'GET', '/banking/overview');
    expect(o.body.comingUp).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'EMI', title: 'Personal Loan EMI', amountPaise: 1_949_900, date: today(), autoPay: true, loanId })]));
  });
});

// ------------------------------------------------------------------ foreclosure

describe('Foreclosure: quote + POST /loans/:id/foreclose + confirm', () => {
  it('quote on disbursal day: outstanding, 0 days, no fee', async () => {
    const { c, loanId } = await activeLoan();
    const q = await call(ctx, c.id, 'GET', `/loans/${loanId}/foreclosure-quote`);
    expect(q.status).toBe(200);
    expect(q.body).toEqual({ asOf: today(), outstandingPrincipalPaise: 60_000_000, dueUnpaidInterestPaise: 0, brokenPeriodDays: 0, brokenPeriodInterestPaise: 0, totalPaise: 60_000_000, feePaise: 0 });
  });

  it('[B6] EMI 1 due today and not yet collected: quote adds its interest', async () => {
    const { c, loanId } = await activeLoan();
    await makeEmi1DueToday(loanId);
    const q = await call(ctx, c.id, 'GET', `/loans/${loanId}/foreclosure-quote`);
    expect(q.body).toMatchObject({ dueUnpaidInterestPaise: 524_500, brokenPeriodDays: 0, totalPaise: 60_524_500 });
  });

  it('happy path with OTP; [B4] two simultaneous confirms execute once with identical bodies; a later confirm returns the stored body', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 60_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ actionId: expect.any(String), status: 'AWAITING_OTP', devOtp: expect.stringMatching(/^\d{6}$/) });
    const [x, y] = await Promise.all([confirm(c, created.body.actionId, created.body.devOtp), confirm(c, created.body.actionId, created.body.devOtp)]);
    expect(x.status).toBe(200);
    expect(y.status).toBe(200);
    expect(x.body).toEqual(y.body);
    expect(x.body).toMatchObject({ kind: 'LOAN_FORECLOSE', status: 'DONE', failureCode: null, result: { loanId, paidPaise: 60_000_000, reference: expect.any(String) } });
    const later = await confirm(c, created.body.actionId, '000000');
    expect(later.body).toEqual(x.body);
    const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loan).toMatchObject({ status: 'CLOSED', closeReason: 'FORECLOSED', outstandingPrincipalPaise: 0n });
    expect(await ctx.prisma.loanRepayment.count({ where: { loanId, kind: 'FORECLOSURE' } })).toBe(1);
    expect(await ctx.prisma.loanInstalment.count({ where: { loanId, status: 'CANCELLED' } })).toBe(36);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'LOAN_FORECLOSED' } })).toBe(1);
    await reconcile(c.accountId);
    await fundingNetForLoan(loanId);
    const q = await call(ctx, c.id, 'GET', `/loans/${loanId}/foreclosure-quote`);
    expect(q.status).toBe(422);
    expect(q.body.code).toBe('INVALID_STATE');
    const again = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    expect(again.body.code).toBe('INVALID_STATE');
  });

  it('422 INSUFFICIENT_FUNDS at create; ACCOUNT_NOT_ELIGIBLE for a ledger account; 404 for another customer’s account', async () => {
    const { c, loanId } = await activeLoan();
    await drain(c.accountId);
    const r = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('INSUFFICIENT_FUNDS');
    const dep = await productLedgerAccount(ctx, c.id, 'DEPOSIT');
    const e = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: dep.id }, { 'idempotency-key': key() });
    expect(e.body.code).toBe('ACCOUNT_NOT_ELIGIBLE');
    const other = await customer();
    expect((await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: other.accountId }, { 'idempotency-key': key() })).status).toBe(404);
  });

  it('funds gone between create and confirm → FAILED INSUFFICIENT_FUNDS (stored), loan untouched', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 1_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    await drain(c.accountId);
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS', result: null });
    expect((await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).status).toBe('ACTIVE');
    expect((await confirm(c, created.body.actionId, created.body.devOtp)).body).toEqual(r.body);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'PRODUCT_ACTION_FAILED' } })).toBe(1);
  });

  it('OTP: wrong → OTP_INVALID with attemptsLeft; resend; 3rd wrong → FAILED OTP_FAILED; resend then INVALID_STATE', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 60_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    const wrong = created.body.devOtp === '111111' ? '222222' : '111111';
    const w1 = await confirm(c, created.body.actionId, wrong);
    expect(w1.status).toBe(422);
    expect(w1.body).toMatchObject({ code: 'OTP_INVALID', attemptsLeft: 2 });
    const rs = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/resend-otp`);
    expect(rs.status).toBe(200);
    expect(rs.body).toMatchObject({ devOtp: expect.stringMatching(/^\d{6}$/) });
    const wrong2 = rs.body.devOtp === '111111' ? '222222' : '111111';
    expect((await confirm(c, created.body.actionId, wrong2)).body.attemptsLeft).toBe(1);
    const w3 = await confirm(c, created.body.actionId, wrong2);
    expect(w3.status).toBe(200);
    expect(w3.body).toMatchObject({ status: 'FAILED', failureCode: 'OTP_FAILED' });
    const rs2 = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/resend-otp`);
    expect(rs2.body.code).toBe('INVALID_STATE');
    expect((await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).status).toBe('ACTIVE');
    // someone else's action id is 404
    const other = await customer();
    expect((await confirm(other, created.body.actionId, '123456')).status).toBe(404);
  });

  it('[B5] EMI collection vs foreclosure confirm, concurrently, ×20', async () => {
    const jobs = ctx.app.get(LoansJobs);
    for (let i = 0; i < 20; i++) {
      const { c, loanId } = await activeLoan();
      await makeEmi1DueToday(loanId);
      await fund(c.accountId, 70_000_000n);
      const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
      expect(created.status).toBe(201);
      const [, conf] = await Promise.all([jobs.collectDue(), confirm(c, created.body.actionId, created.body.devOtp)]);
      expect(conf.body.status).toBe('DONE');
      const loan = await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
      expect(loan).toMatchObject({ status: 'CLOSED', closeReason: 'FORECLOSED', outstandingPrincipalPaise: 0n });
      const i1 = await ctx.prisma.loanInstalment.findFirstOrThrow({ where: { loanId, seq: 1 } });
      const emis = await ctx.prisma.loanRepayment.count({ where: { loanId, kind: 'EMI', status: 'SUCCESS' } });
      expect(emis).toBeLessThanOrEqual(1);
      if (i1.status === 'PAID') {
        expect(emis).toBe(1);
        expect(conf.body.result.paidPaise).toBe(58_574_600); // EMI won: outstanding after EMI, nothing due, 0 days
      } else {
        expect(i1.status).toBe('CANCELLED');
        expect(emis).toBe(0);
        expect(conf.body.result.paidPaise).toBe(60_524_500); // foreclosure won: includes EMI 1 interest
      }
      await reconcile(c.accountId);
      await fundingNetForLoan(loanId);
    }
  });
});

// ------------------------------------------------------------------ pre-approved

describe('Pre-approved personal loan', () => {
  it('GET: score ≥ 750 → ₹12,00,000 at 10.49%; 700–749 → ₹5,00,000 at 11.74%; < 700 → SCORE_TOO_LOW', async () => {
    const hi = await customer({ minScore: 750 });
    expect((await call(ctx, hi.id, 'GET', '/loans/pre-approved')).body).toEqual({
      eligible: true, ineligibleReason: null, maxAmountPaise: 120_000_000, minAmountPaise: 5_000_000, rateBps: 1049, minTenureMonths: 12, maxTenureMonths: 72, feeBps: 100,
    });
    const mid = await customer({ minScore: 700, maxScore: 749 });
    expect((await call(ctx, mid.id, 'GET', '/loans/pre-approved')).body).toMatchObject({ eligible: true, maxAmountPaise: 50_000_000, rateBps: 1174 });
    const lo = await customer({ maxScore: 699 });
    expect((await call(ctx, lo.id, 'GET', '/loans/pre-approved')).body).toMatchObject({ eligible: false, ineligibleReason: 'SCORE_TOO_LOW', maxAmountPaise: null, rateBps: null });
    const r = await call(ctx, lo.id, 'POST', '/loans/pre-approved', { amountPaise: 10_000_000, tenureMonths: 12, disbursalAccountId: lo.accountId }, { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('NOT_ELIGIBLE');
  });

  it('OTP confirm creates a DISBURSED PRE_APPROVED application (Approved → Disbursed) and the loan; then the offer is gone', async () => {
    const c = await customer({ minScore: 750 });
    const before = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    const k = key();
    const body = { amountPaise: 30_000_000, tenureMonths: 24, disbursalAccountId: c.accountId };
    const created = await call(ctx, c.id, 'POST', '/loans/pre-approved', body, { 'idempotency-key': k });
    expect(created.status).toBe(201);
    const replay = await call(ctx, c.id, 'POST', '/loans/pre-approved', body, { 'idempotency-key': k });
    expect(replay.body).toEqual(created.body);
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.body).toMatchObject({ kind: 'LOAN_PREAPPROVED', status: 'DONE', result: { creditedPaise: 29_700_000, feePaise: 300_000, reference: expect.stringMatching(/^NXL-PL-/) } });
    const after = (await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise;
    expect(after - before).toBe(29_700_000n);
    const app = await call(ctx, c.id, 'GET', `/applications/${r.body.result.applicationId}`);
    expect(app.body).toMatchObject({ channel: 'PRE_APPROVED', status: 'DISBURSED', rateBps: 1049, loanId: r.body.result.loanId });
    expect(app.body.timeline.map((t: { status: string }) => t.status)).toEqual(['APPROVED', 'DISBURSED']);
    const row = await ctx.prisma.application.findUniqueOrThrow({ where: { id: r.body.result.applicationId } });
    expect(row).toMatchObject({ recommendation: 'APPROVE', recommendationReasons: ['PRE_APPROVED'], employmentType: null, monthlyIncomePaise: null, foirBps: null, reviewStartedAt: null, decidedByAdminId: null });
    expect((await ctx.prisma.loan.findUniqueOrThrow({ where: { id: r.body.result.loanId } })).preApproved).toBe(true);
    expect((await call(ctx, c.id, 'GET', '/loans/pre-approved')).body).toMatchObject({ eligible: false, ineligibleReason: 'ACTIVE_PREAPPROVED_LOAN' });
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'LOAN_PREAPPROVED_ACCEPTED' } })).toBe(1);
    await reconcile(c.accountId);
  });

  it('two pending offers confirmed concurrently: only one disburses, the other FAILED NOT_ELIGIBLE (advisory lock)', async () => {
    const c = await customer({ minScore: 750 });
    const body = { amountPaise: 10_000_000, tenureMonths: 12, disbursalAccountId: c.accountId };
    const a = await call(ctx, c.id, 'POST', '/loans/pre-approved', body, { 'idempotency-key': key() });
    const b = await call(ctx, c.id, 'POST', '/loans/pre-approved', body, { 'idempotency-key': key() });
    const [x, y] = await Promise.all([confirm(c, a.body.actionId, a.body.devOtp), confirm(c, b.body.actionId, b.body.devOtp)]);
    expect([x.body.status, y.body.status].sort()).toEqual(['DONE', 'FAILED']);
    expect([x.body.failureCode, y.body.failureCode]).toContain('NOT_ELIGIBLE');
    expect(await ctx.prisma.loan.count({ where: { customerId: c.id } })).toBe(1);
  });

  it.each([
    [{ amountPaise: 4_999_900 }, 'AMOUNT_OUT_OF_RANGE'],
    [{ amountPaise: 120_000_100 }, 'AMOUNT_OUT_OF_RANGE'],
    [{ tenureMonths: 11 }, 'TENURE_OUT_OF_RANGE'],
  ])('422 for %o → %s', async (o, code) => {
    const c = await customer({ minScore: 750 });
    const r = await call(ctx, c.id, 'POST', '/loans/pre-approved', { amountPaise: 10_000_000, tenureMonths: 12, disbursalAccountId: c.accountId, ...o }, { 'idempotency-key': key() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe(code);
  });

  it('ACCOUNT_NOT_ELIGIBLE for a CREDIT_CARD ledger account; 404 for another customer’s', async () => {
    const c = await customer({ minScore: 750 });
    const cc = await productLedgerAccount(ctx, c.id, 'CREDIT_CARD');
    const r = await call(ctx, c.id, 'POST', '/loans/pre-approved', { amountPaise: 10_000_000, tenureMonths: 12, disbursalAccountId: cc.id }, { 'idempotency-key': key() });
    expect(r.body.code).toBe('ACCOUNT_NOT_ELIGIBLE');
    const other = await customer();
    const o = await call(ctx, c.id, 'POST', '/loans/pre-approved', { amountPaise: 10_000_000, tenureMonths: 12, disbursalAccountId: other.accountId }, { 'idempotency-key': key() });
    expect(o.status).toBe(404);
  });
});

// ------------------------------------------------------------------ ADR-0037: audit in the money transaction

describe('ADR-0037 audit atomicity', () => {
  /** Makes AuditService.write throw for one action (others pass through). */
  function failAuditFor(action: string) {
    const audit = ctx.app.get(AuditService);
    const real = audit.write.bind(audit);
    return jest.spyOn(audit, 'write').mockImplementation((input, tx) => {
      if (input.action === action) throw new Error('audit down');
      return real(input, tx);
    });
  }

  it('ProductAction DONE: a failing audit write rolls the foreclosure back; the action stays AWAITING_OTP', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 60_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    const spy = failAuditFor('LOAN_FORECLOSED');
    try {
      const r = await confirm(c, created.body.actionId, created.body.devOtp);
      expect(r.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect((await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).status).toBe('ACTIVE');
    expect(await ctx.prisma.loanRepayment.count({ where: { loanId, kind: 'FORECLOSURE' } })).toBe(0);
    expect((await ctx.prisma.productAction.findUniqueOrThrow({ where: { id: created.body.actionId } })).status).toBe('AWAITING_OTP');
  });

  it('ProductAction DONE: the audit row exists once the action is DONE', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 60_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    const r = await confirm(c, created.body.actionId, created.body.devOtp);
    expect(r.body.status).toBe('DONE');
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'LOAN_FORECLOSED' } })).toBe(1);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'LOAN_CLOSED' } })).toBe(1);
  });

  it('admin decision: a failing audit write rolls the approval back (no loan, application undecided)', async () => {
    const c = await customer({ minScore: 800 });
    const app = await apply(c);
    const spy = failAuditFor('APPLICATION_APPROVED');
    try {
      const r = await approve(app.id);
      expect(r.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    const a = await ctx.prisma.application.findUniqueOrThrow({ where: { id: app.id } });
    expect(a.status).toBe('SUBMITTED');
    expect(a.loanId).toBeNull();
    expect(await ctx.prisma.loan.count({ where: { customerId: c.id } })).toBe(0);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: c.id, action: 'LOAN_DISBURSED' } })).toBe(0);
  });

  it('admin decline: a failing audit write rolls the decline back', async () => {
    const c = await customer({ minScore: 800 });
    const app = await apply(c);
    const spy = failAuditFor('APPLICATION_DECLINED');
    try {
      const r = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${app.id}/decline`, { note: 'Not eligible' }, { 'idempotency-key': key() });
      expect(r.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect((await ctx.prisma.application.findUniqueOrThrow({ where: { id: app.id } })).status).toBe('SUBMITTED');
  });

  it('EMI job: a failing audit write rolls the EMI back (instalment stays SCHEDULED, no repayment, no posting)', async () => {
    const { c, loanId } = await activeLoan();
    await makeEmi1DueToday(loanId);
    const before = await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } });
    const spy = failAuditFor('EMI_COLLECTED');
    try {
      await ctx.app.get(LoansJobs).collectDue();
    } finally {
      spy.mockRestore();
    }
    const i1 = await ctx.prisma.loanInstalment.findFirstOrThrow({ where: { loanId, seq: 1 } });
    expect(i1.status).toBe('SCHEDULED');
    expect(await ctx.prisma.loanRepayment.count({ where: { loanId, status: 'SUCCESS' } })).toBe(0);
    expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).balancePaise).toBe(before.balancePaise);
  });
});

describe('N5 / N6 validation', () => {
  it('N5: an unknown ?type= on the admin list is 400, not 403', async () => {
    const r = await adminCall(ctx, KARAN, 'GET', '/admin/applications?type=BOGUS');
    expect(r.status).toBe(400);
  });

  it('N6: loan application monthly income has a floor of ₹1,000 (100000 paise)', async () => {
    const c = await customer({ minScore: 800 });
    const low = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, { monthlyIncomePaise: 99_999 }), { 'idempotency-key': key() });
    expect(low.status).toBe(400);
    const ok = await call(ctx, c.id, 'POST', '/loans/applications', applyBody(c, { monthlyIncomePaise: 100_000 }), { 'idempotency-key': key() });
    expect([201, 422]).toContain(ok.status); // passes validation (a rule outcome is fine)
    expect(ok.status).not.toBe(400);
  });
});

describe('N8: product-action confirm does not require an Idempotency-Key (TD §4.3: the action row is the replay record)', () => {
  it('confirms without the header, and a repeat returns the stored result', async () => {
    const { c, loanId } = await activeLoan();
    await fund(c.accountId, 60_000_000n);
    const created = await call(ctx, c.id, 'POST', `/loans/${loanId}/foreclose`, { fromAccountId: c.accountId }, { 'idempotency-key': key() });
    const first = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/confirm`, { otp: created.body.devOtp });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('DONE');
    const again = await call(ctx, c.id, 'POST', `/product-actions/${created.body.actionId}/confirm`, { otp: '000000' });
    expect(again.body).toEqual(first.body);
  });
});
