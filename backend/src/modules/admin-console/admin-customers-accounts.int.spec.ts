/**
 * GET /admin/customers (+ :id, holdings, kyc) and GET /admin/accounts (+ :id, postings).
 * TD §5.2, §5.3. Real AppModule, real DB. Fixtures are left behind (audit rows are append-only).
 */
import { randomUUID } from 'crypto';
import { adminCall, newCustomer, useIntApp } from '../../test-support/int-harness';

jest.setTimeout(120_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const COMPLIANCE = 'adm-neha-kulkarni';
const CREDIT = 'adm-karan-malhotra';
const IAM = 'adm-vivek-rao';
const get = (as: string | null, path: string) => adminCall(ctx, as, 'GET', path);

describe('GET /admin/customers', () => {
  it('lists with the exact item shape, masked mobile and counts; searches name, "first last", email, mobile, number', async () => {
    const c = await newCustomer(ctx, 'Zephyra');
    const row = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
    const r = await get(OPS, `/admin/customers?q=${encodeURIComponent(`Zephyra ${row.lastName}`)}`);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    const it = r.body.items[0];
    expect(Object.keys(it).sort()).toEqual(
      ['activated', 'createdAt', 'customerNumber', 'email', 'id', 'kycStatus', 'lastLoginAt', 'mobileMasked', 'name', 'relationshipValuePaise', 'status', 'tier'].sort(),
    );
    expect(it).toMatchObject({ id: c.id, name: `Zephyra ${row.lastName}`, status: 'ACTIVE', activated: true, tier: 'CLASSIC', relationshipValuePaise: 10_000_000, lastLoginAt: null });
    expect(it.mobileMasked).toBe(`XXXXXX${row.mobile.slice(-4)}`);
    expect(JSON.stringify(r.body)).not.toContain(row.mobile);
    expect(JSON.stringify(r.body)).not.toContain('passwordHash');
    expect(r.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(Object.keys(r.body.counts).sort()).toEqual(['active', 'closed', 'debitFrozen', 'total', 'totalFrozen']);
    for (const q of [row.email, row.mobile, row.customerNumber!, row.lastName.toLowerCase()]) {
      const s = await get(OPS, `/admin/customers?q=${encodeURIComponent(q)}`);
      expect(s.body.items.map((i: { id: string }) => i.id)).toContain(c.id);
    }
  });

  it('filters by status / kycStatus / activated; counts ignore the status filter', async () => {
    const c = await newCustomer(ctx, 'Filtera');
    const q = `q=Filtera`;
    const all = await get(OPS, `/admin/customers?${q}`);
    const none = await get(OPS, `/admin/customers?${q}&status=TOTAL_FROZEN`);
    expect(none.status).toBe(200);
    expect(none.body.items.map((i: { id: string }) => i.id)).not.toContain(c.id);
    expect(none.body.counts.total).toBe(all.body.counts.total);
    expect((await get(OPS, `/admin/customers?${q}&status=ACTIVE,CLOSED&kycStatus=APPROVED&activated=true`)).body.items.map((i: { id: string }) => i.id)).toContain(c.id);
    expect((await get(OPS, `/admin/customers?${q}&activated=false`)).body.items.map((i: { id: string }) => i.id)).not.toContain(c.id);
  });

  it('paginates and whitelists sort and filter values (400)', async () => {
    const r = await get(OPS, '/admin/customers?pageSize=1&page=2&sort=name_asc');
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeLessThanOrEqual(1);
    expect(r.body).toMatchObject({ page: 2, pageSize: 1 });
    for (const bad of ['sort=passwordHash', 'pageSize=101', 'page=0', 'status=NOPE', 'activated=maybe']) {
      expect((await get(OPS, `/admin/customers?${bad}`)).status).toBe(400);
    }
    for (const sort of ['value_desc', 'lastLogin_desc', 'createdAt_desc']) expect((await get(OPS, `/admin/customers?sort=${sort}&pageSize=3`)).status).toBe(200);
  });

  it('403 PERMISSION_DENIED for Product Manager and IAM Administrator', async () => {
    for (const a of ['adm-rhea-kapadia', IAM]) {
      const r = await get(a, '/admin/customers');
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('PERMISSION_DENIED');
    }
    expect((await get(null, '/admin/customers')).body.code).toBe('ADMIN_UNKNOWN');
  });
});

describe('GET /admin/customers/:id', () => {
  it('returns the AdminCustomer shape with the full mobile; allowedTransitions and closeBlockers follow the role', async () => {
    const c = await newCustomer(ctx, 'Detaila');
    const ops = await get(OPS, `/admin/customers/${c.id}`);
    expect(ops.status).toBe(200);
    const mobile = (await ctx.prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).mobile;
    expect(ops.body).toMatchObject({ id: c.id, mobile, status: 'ACTIVE', activated: true, statusChangedBy: null, summary: { accounts: 1, activeLoans: 0, activeDeposits: 0 } });
    expect(ops.body.allowedTransitions).toEqual(['DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED']);
    expect(ops.body.closeBlockers.map((b: { code: string }) => b.code)).toContain('BALANCE_NOT_ZERO');
    const comp = await get(COMPLIANCE, `/admin/customers/${c.id}`);
    expect(comp.body.allowedTransitions).toEqual(['DEBIT_FROZEN', 'TOTAL_FROZEN']);
    expect(comp.body.closeBlockers).toEqual([]);
    const cm = await get(CREDIT, `/admin/customers/${c.id}`);
    expect(cm.body.allowedTransitions).toEqual([]);
    expect(JSON.stringify(ops.body)).not.toMatch(/passwordHash|authIdentityId/);
  });
  it('404 unknown, 400 malformed, 403 without permission', async () => {
    expect((await get(OPS, `/admin/customers/${randomUUID()}`)).status).toBe(404);
    expect((await get(OPS, '/admin/customers/not-a-uuid')).status).toBe(400);
    expect((await get(IAM, `/admin/customers/${randomUUID()}`)).body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /admin/customers/:id/holdings and /kyc', () => {
  it('holdings returns the four arrays (bank accounts only)', async () => {
    const c = await newCustomer(ctx, 'Holdera');
    await ctx.prisma.account.create({ data: { customerId: c.id, type: 'DEPOSIT', accountNumber: `DP-${randomUUID().slice(0, 8)}` } });
    const r = await get(OPS, `/admin/customers/${c.id}/holdings`);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['accounts', 'cards', 'deposits', 'loans']);
    expect(r.body.accounts).toHaveLength(1);
    expect(r.body.accounts[0]).toMatchObject({ id: c.accountId, accountNumber: c.accountNumber, type: 'SAVINGS' });
    expect(r.body.cards.length).toBeGreaterThanOrEqual(1);
    expect(r.body.cards[0]).toHaveProperty('panLast4');
    expect((await get(OPS, `/admin/customers/${randomUUID()}/holdings`)).status).toBe(404);
    expect((await get(IAM, `/admin/customers/${c.id}/holdings`)).status).toBe(403);
  });

  it('kyc lists submissions without drafts, with resolved reviewer', async () => {
    const c = await newCustomer(ctx, 'Kycera');
    const base = { customerId: c.id, step: 'review', personalInfo: {}, address: {}, documents: {} };
    await ctx.prisma.kycSubmission.create({ data: { ...base, status: 'IN_PROGRESS' } });
    await ctx.prisma.kycSubmission.create({
      data: { ...base, status: 'APPROVED', autoChecks: { passed: 4, total: 5, failures: [], faceMatchPercent: 90, riskFlags: [] }, reviewedBy: COMPLIANCE, reviewedAt: new Date(), reviewerNote: 'ok' },
    });
    const r = await get(OPS, `/admin/customers/${c.id}/kyc`);
    expect(r.status).toBe(200);
    expect(r.body.kycStatus).toBe('APPROVED');
    expect(r.body.submissions).toHaveLength(1);
    expect(r.body.submissions[0]).toMatchObject({ status: 'APPROVED', reviewedBy: { id: COMPLIANCE, name: 'Neha Kulkarni' }, reviewerNote: 'ok', autoChecks: { passed: 4, total: 5 } });
    expect((await get(OPS, `/admin/customers/${randomUUID()}/kyc`)).status).toBe(404);
    expect((await get(IAM, `/admin/customers/${c.id}/kyc`)).status).toBe(403);
  });
});

describe('GET /admin/accounts', () => {
  it('lists bank accounts only, with the exact row shape and counts honouring q but not status', async () => {
    const c = await newCustomer(ctx, 'Acctera');
    await ctx.prisma.account.create({ data: { customerId: c.id, type: 'DEPOSIT', accountNumber: `DP-${randomUUID().slice(0, 8)}` } });
    const r = await get(OPS, `/admin/accounts?customerId=${c.id}`);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      ['accountNumber', 'availablePaise', 'balancePaise', 'customer', 'holdPaise', 'id', 'isPrimary', 'openedAt', 'overdraftLimitPaise', 'status', 'type'].sort(),
    );
    expect(r.body.items[0]).toMatchObject({ accountNumber: c.accountNumber, balancePaise: 10_000_000, availablePaise: 10_000_000, isPrimary: true, customer: { id: c.id } });
    expect(r.body.counts).toEqual({ total: 1, active: 1, closed: 0, totalBalancePaise: 10_000_000 });
    expect((await get(OPS, `/admin/accounts?q=${c.accountNumber}`)).body.items[0].id).toBe(c.accountId);
    expect((await get(OPS, `/admin/accounts?customerId=${c.id}&status=CLOSED`)).body.items).toHaveLength(0);
    expect((await get(OPS, `/admin/accounts?customerId=${c.id}&type=CURRENT`)).body.total).toBe(0);
    expect((await get(OPS, '/admin/accounts?type=SYSTEM')).status).toBe(400);
    expect((await get(OPS, '/admin/accounts?sort=nope')).status).toBe(400);
    expect((await get(OPS, '/admin/accounts?sort=balance_desc')).status).toBe(200);
  });
  it('403 for Credit Manager and IAM', async () => {
    for (const a of [CREDIT, IAM]) expect((await get(a, '/admin/accounts')).body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /admin/accounts/:id and /postings', () => {
  it('detail adds ifsc, branch, rate and customerStatus; non-bank and unknown ids are 404', async () => {
    const c = await newCustomer(ctx, 'Posta');
    const d = await get(OPS, `/admin/accounts/${c.accountId}`);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ id: c.accountId, ifsc: expect.any(String), branch: expect.any(String), interestRateBps: expect.any(Number), customerStatus: 'ACTIVE' });
    const sys = await ctx.prisma.account.findFirstOrThrow({ where: { systemCode: 'FEE_INCOME' } });
    const dep = await ctx.prisma.account.create({ data: { customerId: c.id, type: 'DEPOSIT', accountNumber: `DP-${randomUUID().slice(0, 8)}` } });
    for (const id of [sys.id, dep.id, randomUUID()]) expect((await get(OPS, `/admin/accounts/${id}`)).status).toBe(404);
    expect((await get(OPS, '/admin/accounts/xyz')).status).toBe(400);
    expect((await get(CREDIT, `/admin/accounts/${c.accountId}`)).status).toBe(403);
  });

  it('postings are newest first, paginated, filterable by type and date, with signed amounts', async () => {
    const c = await newCustomer(ctx, 'Postb');
    const r = await get(COMPLIANCE, `/admin/accounts/${c.accountId}/postings`);
    expect(r.status).toBe(200);
    expect(r.body.pageSize).toBe(25);
    expect(r.body.total).toBeGreaterThan(1);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      ['amountPaise', 'balanceAfterPaise', 'createdAt', 'description', 'id', 'journalEntryId', 'journalType', 'narration', 'reference', 'valueDate'].sort(),
    );
    const dates = r.body.items.map((i: { valueDate: string }) => Date.parse(i.valueDate));
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    const credits = await get(OPS, `/admin/accounts/${c.accountId}/postings?type=credit`);
    expect(credits.body.items.every((i: { amountPaise: number }) => i.amountPaise > 0)).toBe(true);
    const debits = await get(OPS, `/admin/accounts/${c.accountId}/postings?type=debit`);
    expect(debits.body.items.every((i: { amountPaise: number }) => i.amountPaise < 0)).toBe(true);
    expect(credits.body.total + debits.body.total).toBe(r.body.total);
    expect((await get(OPS, `/admin/accounts/${c.accountId}/postings?from=2000-01-01&to=2000-01-02`)).body.total).toBe(0);
    expect((await get(OPS, `/admin/accounts/${c.accountId}/postings?from=nope`)).status).toBe(400);
    expect((await get(OPS, `/admin/accounts/${c.accountId}/postings?type=x`)).status).toBe(400);
    expect((await get(OPS, `/admin/accounts/${c.accountId}/postings?pageSize=2&page=2`)).body.items).toHaveLength(2);
    expect((await get(CREDIT, `/admin/accounts/${c.accountId}/postings`)).status).toBe(403);
    expect((await get(OPS, `/admin/accounts/${randomUUID()}/postings`)).status).toBe(404);
  });
});
