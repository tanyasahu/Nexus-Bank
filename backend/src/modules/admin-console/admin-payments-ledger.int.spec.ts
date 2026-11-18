/**
 * GET /admin/payments (+ :id) and GET /admin/ledger (+ :id). TD §5.4. Real AppModule, real DB.
 */
import { randomUUID } from 'crypto';
import { LedgerService } from '../banking/ledger/ledger.service';
import { adminCall, newCustomer, TestCustomer, useIntApp } from '../../test-support/int-harness';

jest.setTimeout(120_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const COMPLIANCE = 'adm-neha-kulkarni';
const CREDIT = 'adm-karan-malhotra';
const get = (as: string | null, path: string) => adminCall(ctx, as, 'GET', path);

async function payment(c: TestCustomer, over: Record<string, unknown> = {}) {
  return ctx.prisma.payment.create({
    data: {
      customerId: c.id,
      fromAccountId: c.accountId,
      kind: 'TRANSFER',
      mode: 'IMPS',
      payeeName: 'Payee Person',
      amountPaise: 150_000n,
      status: 'SUCCESS',
      reference: `NXB-IT-${randomUUID().slice(0, 12)}`,
      idempotencyKey: randomUUID(),
      ...over,
    } as never,
  });
}

/** A real balanced journal: customer pays ₹1,500 to the external clearing account. */
async function journalFor(c: TestCustomer) {
  const ext = await ctx.prisma.account.findFirstOrThrow({ where: { systemCode: 'EXTERNAL_CLEARING' } });
  return ctx.app.get(LedgerService).post({
    type: 'TRANSFER',
    description: 'Ledger test payee',
    lines: [
      { accountId: c.accountId, amountPaise: -150_000n, narration: 'IMPS out' },
      { accountId: ext.id, amountPaise: 150_000n, narration: 'IMPS in' },
    ],
  });
}

describe('GET /admin/payments', () => {
  it('lists with the exact row shape, failure label, counts that ignore the status filter, and searches', async () => {
    const c = await newCustomer(ctx, 'Payera');
    await payment(c, { status: 'SUCCESS', utr: '123456789012' });
    const failed = await payment(c, { status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS', amountPaise: 999_900n, payeeName: 'Needle Payee' });
    await payment(c, { status: 'AWAITING_OTP', mode: 'NEFT' });
    const r = await get(OPS, `/admin/payments?customerId=${c.id}&status=FAILED`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      ['amountPaise', 'completedAt', 'createdAt', 'customer', 'failureCode', 'failureReason', 'feePaise', 'fromAccountNumber', 'id', 'kind', 'mode', 'payeeName', 'reference', 'remarks', 'status', 'utr'].sort(),
    );
    expect(r.body.items[0]).toMatchObject({ id: failed.id, failureCode: 'INSUFFICIENT_FUNDS', failureReason: 'Insufficient balance', amountPaise: 999_900, fromAccountNumber: c.accountNumber, customer: { id: c.id } });
    expect(r.body.counts).toEqual({ all: 3, awaitingOtp: 1, processing: 0, success: 1, failed: 1 });
    for (const q of ['Needle', failed.reference.toLowerCase(), '123456789012', c.accountNumber]) {
      expect((await get(OPS, `/admin/payments?customerId=${c.id}&q=${encodeURIComponent(q)}`)).body.total).toBeGreaterThanOrEqual(1);
    }
    expect((await get(OPS, `/admin/payments?customerId=${c.id}&mode=NEFT,UPI`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/payments?customerId=${c.id}&minAmountPaise=500000`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/payments?customerId=${c.id}&maxAmountPaise=1`)).body.total).toBe(0);
    expect((await get(OPS, `/admin/payments?customerId=${c.id}&sort=amount_desc`)).body.items[0].id).toBe(failed.id);
    expect((await get(OPS, `/admin/payments?customerId=${c.id}&from=2000-01-01&to=2000-01-02`)).body.total).toBe(0);
  });
  it('400 on bad filters; 403 for Credit Manager', async () => {
    for (const bad of ['status=NOPE', 'sort=x', 'from=1', 'minAmountPaise=-1', 'pageSize=0']) expect((await get(OPS, `/admin/payments?${bad}`)).status).toBe(400);
    expect((await get(CREDIT, '/admin/payments')).body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /admin/payments/:id', () => {
  it('returns detail with the journal and audit rows for a paid payment', async () => {
    const c = await newCustomer(ctx, 'Paydet');
    const j = await journalFor(c);
    const p = await payment(c, { journalEntryId: j.id, upiId: 'a@nxbk', billerId: null });
    await ctx.prisma.auditLogEntry.create({ data: { customerId: c.id, actorType: 'SYSTEM', action: 'PAYMENT_COMPLETED', metadata: { paymentId: p.id } } });
    const r = await get(COMPLIANCE, `/admin/payments/${p.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: p.id, upiId: 'a@nxbk', toAccountNumber: null, billerName: null, cardLast4: null, scheduledTransferId: null });
    expect(r.body.journal).toMatchObject({ id: j.id, balanced: true, sumPaise: 0, payment: { id: p.id } });
    expect(r.body.journal.postings).toHaveLength(2);
    expect(r.body.audit).toHaveLength(1);
    expect(r.body.audit[0]).toMatchObject({ action: 'PAYMENT_COMPLETED', actorType: 'SYSTEM', actorName: 'System', customer: { id: c.id } });
  });
  it('journal is null when no money moved; 404 / 400 / 403', async () => {
    const c = await newCustomer(ctx, 'Paynone');
    const p = await payment(c, { status: 'FAILED', failureCode: 'DEBIT_FROZEN' });
    const r = await get(OPS, `/admin/payments/${p.id}`);
    expect(r.body.journal).toBeNull();
    expect(r.body.failureReason).toBe('Account restricted');
    expect((await get(OPS, `/admin/payments/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/payments/zzz')).status).toBe(400);
    expect((await get(CREDIT, `/admin/payments/${p.id}`)).status).toBe(403);
  });
});

describe('GET /admin/ledger', () => {
  it('lists journals with amount, posting count, owners, balanced flag; filters and sorts', async () => {
    const c = await newCustomer(ctx, 'Ledgera');
    const j = await journalFor(c);
    const r = await get(OPS, `/admin/ledger?accountId=${c.accountId}&type=TRANSFER`);
    expect(r.status).toBe(200);
    const row = r.body.items.find((i: { id: string }) => i.id === j.id);
    expect(Object.keys(row).sort()).toEqual(
      ['amountPaise', 'balanced', 'category', 'createdAt', 'customers', 'description', 'id', 'postingCount', 'reference', 'type', 'valueDate'].sort(),
    );
    expect(row).toMatchObject({ amountPaise: 150_000, postingCount: 2, balanced: true, type: 'TRANSFER', customers: [{ id: c.id }] });
    expect((await get(OPS, `/admin/ledger?customerId=${c.id}&q=${j.reference}`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/ledger?q=${c.accountNumber}`)).body.total).toBeGreaterThanOrEqual(1);
    expect((await get(OPS, `/admin/ledger?customerId=${c.id}&type=BILL`)).body.total).toBe(0);
    const amt = await get(OPS, `/admin/ledger?customerId=${c.id}&sort=amount_desc&pageSize=100`);
    const sums = amt.body.items.map((i: { amountPaise: number }) => i.amountPaise);
    expect(sums).toEqual([...sums].sort((a: number, b: number) => b - a));
    expect((await get(OPS, '/admin/ledger?type=NOPE')).status).toBe(400);
    expect((await get(OPS, '/admin/ledger?sort=x')).status).toBe(400);
    expect((await get(CREDIT, '/admin/ledger')).body.code).toBe('PERMISSION_DENIED');
  });
  it('every journal on a page of the real ledger is flagged balanced', async () => {
    const r = await get(OPS, '/admin/ledger?pageSize=100');
    expect(r.body.items.length).toBeGreaterThan(0);
    expect(r.body.items.every((i: { balanced: boolean }) => i.balanced)).toBe(true);
  });
});

describe('GET /admin/ledger/:id', () => {
  it('returns postings that sum to zero, with system labels and customer refs', async () => {
    const c = await newCustomer(ctx, 'Ledgerb');
    const j = await journalFor(c);
    const r = await get(COMPLIANCE, `/admin/ledger/${j.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: j.id, sumPaise: 0, balanced: true, payment: null });
    const labels = r.body.postings.map((p: { account: { label: string } }) => p.account.label);
    expect(labels).toContain('EXTERNAL_CLEARING');
    expect(labels).toContain(c.accountNumber);
    const sys = r.body.postings.find((p: { account: { systemCode: string | null } }) => p.account.systemCode)!;
    expect(sys.account.customer).toBeNull();
    expect(r.body.postings.reduce((s: number, p: { amountPaise: number }) => s + p.amountPaise, 0)).toBe(0);
    expect((await get(OPS, `/admin/ledger/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/ledger/q')).status).toBe(400);
    expect((await get(CREDIT, `/admin/ledger/${j.id}`)).status).toBe(403);
  });
});
