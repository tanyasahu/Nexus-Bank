/**
 * GET /admin/audit-log, /actions and /export.csv (TD §5.11, ADR-0031). Real
 * AppModule, real DB. The table is append-only, so each test scopes its
 * assertions to a fresh customer or a unique reason token.
 */
import { ActorType } from '@prisma/client';
import { randomBytes } from 'crypto';
import { adminCall, key, newCustomer, useIntApp } from '../../../test-support/int-harness';
import { AuditService } from '../../customer-identity/audit/audit.service';

jest.setTimeout(90_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon'; // audit.view, no audit.export
const COMPLIANCE = 'adm-neha-kulkarni'; // audit.view + audit.export
const IAM = 'adm-vivek-rao'; // audit.view
const CREDIT = 'adm-karan-malhotra'; // neither

// newCustomer() itself writes activation, account and card audit rows; scope assertions to the three seeded ones.
const scope = (customerId: string) => `customerId=${customerId}&action=CUSTOMER_STATUS_CHANGED,LOGIN_SUCCESS,EMI_FAILED`;
const token = () => randomBytes(5).toString('hex');
const get = (admin: string | null, path: string) => adminCall(ctx, admin, 'GET', path);

/** A customer with three entries: ADMIN (status change), CUSTOMER and SYSTEM. */
async function seeded() {
  const c = await newCustomer(ctx, 'Aud');
  const reason = `reason-${token()}`;
  const r = await adminCall(ctx, OPS, 'POST', `/admin/customers/${c.id}/status`, { toStatus: 'DEBIT_FROZEN', reason }, { 'idempotency-key': key() });
  expect(r.status).toBe(200);
  const audit = ctx.app.get(AuditService);
  await audit.write({ customerId: c.id, actorType: ActorType.CUSTOMER, actorId: c.id, action: 'LOGIN_SUCCESS' });
  await audit.write({ customerId: c.id, actorType: ActorType.SYSTEM, action: 'EMI_FAILED', reason: 'system-reason', metadata: { failureCode: 'ACCOUNT_RESTRICTED' } });
  return { c, reason };
}

describe('GET /admin/audit-log', () => {
  it('returns Page<AdminAuditEntry>, newest first, with resolved actors, labels and customer refs', async () => {
    const { c, reason } = await seeded();
    const r = await get(OPS, `/admin/audit-log?${scope(c.id)}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    const items = r.body.items as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(items.map((i) => i.action)).toEqual(['EMI_FAILED', 'LOGIN_SUCCESS', 'CUSTOMER_STATUS_CHANGED']);
    for (const i of items) {
      expect(Object.keys(i).sort()).toEqual(['action', 'actionLabel', 'actorId', 'actorName', 'actorRole', 'actorType', 'createdAt', 'customer', 'id', 'metadata', 'reason']);
    }
    const [system, customer, admin] = items;
    expect(system).toMatchObject({ actorType: 'SYSTEM', actorId: null, actorName: 'System', actorRole: null, actionLabel: 'EMI failed', reason: 'system-reason', metadata: { failureCode: 'ACCOUNT_RESTRICTED' } });
    expect(customer).toMatchObject({ actorType: 'CUSTOMER', actorId: c.id, actorName: expect.stringMatching(/^Aud Test/), actorRole: null, actionLabel: 'Signed in', reason: null, metadata: null });
    expect(admin).toMatchObject({
      actorType: 'ADMIN',
      actorId: OPS,
      actorName: 'Priya Menon',
      actorRole: 'Operations Manager',
      actionLabel: 'Customer status changed',
      reason,
      metadata: { from: 'ACTIVE', to: 'DEBIT_FROZEN', adminId: OPS, role: 'OPERATIONS_MANAGER' },
    });
    expect(admin.customer).toEqual({ id: c.id, name: expect.stringMatching(/^Aud Test/), customerNumber: expect.stringMatching(/^NX/) });
    expect(typeof admin.createdAt).toBe('string');
  });

  it('an unknown admin actor falls back to the actor id', async () => {
    const c = await newCustomer(ctx, 'Aud');
    await ctx.app.get(AuditService).write({ customerId: c.id, actorType: ActorType.ADMIN, actorId: 'adm-ghost', action: 'SOMETHING_ODD' });
    const r = await get(OPS, `/admin/audit-log?customerId=${c.id}&action=SOMETHING_ODD`);
    expect(r.body.items[0]).toMatchObject({ actorName: 'adm-ghost', actorRole: null, actionLabel: 'Something odd' });
  });

  it('filters: actorType, actorId, action (comma list), q over action and reason, dates', async () => {
    const { c, reason } = await seeded();
    const base = `/admin/audit-log?${scope(c.id)}`;
    const types = await get(OPS, `${base}&actorType=ADMIN,SYSTEM`);
    expect(types.body.items.map((i: { actorType: string }) => i.actorType).sort()).toEqual(['ADMIN', 'SYSTEM']);
    expect((await get(OPS, `${base}&actorId=${OPS}`)).body.total).toBe(1);
    expect((await get(OPS, `/admin/audit-log?customerId=${c.id}&action=LOGIN_SUCCESS,EMI_FAILED`)).body.total).toBe(2);
    expect((await get(OPS, `${base}&q=${reason.toUpperCase()}`)).body.items.map((i: { action: string }) => i.action)).toEqual(['CUSTOMER_STATUS_CHANGED']);
    expect((await get(OPS, `${base}&q=login_succ`)).body.total).toBe(1); // matches the action code
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    expect((await get(OPS, `${base}&from=${today}&to=${today}`)).body.total).toBe(3);
    expect((await get(OPS, `${base}&from=2020-01-01&to=2020-01-02`)).body.total).toBe(0);
  });

  it('paginates with page and pageSize and orders by createdAt then id, fixed', async () => {
    const { c } = await seeded();
    const p1 = await get(OPS, `/admin/audit-log?${scope(c.id)}&pageSize=2&page=1`);
    const p2 = await get(OPS, `/admin/audit-log?${scope(c.id)}&pageSize=2&page=2`);
    expect(p1.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(p1.body.items).toHaveLength(2);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.items[0].action).toBe('CUSTOMER_STATUS_CHANGED');
  });

  it('400 for malformed filters', async () => {
    for (const q of ['actorType=ROBOT', 'from=yesterday', 'to=2026-13-40', 'customerId=not-a-uuid', 'pageSize=101', 'pageSize=0', 'page=abc', 'action=A,,']) {
      const r = await get(OPS, `/admin/audit-log?${q}`);
      expect({ q, status: r.status }).toEqual({ q, status: q === 'action=A,,' ? 200 : 400 });
    }
  });

  it('permissions: Operations, Compliance and IAM may read; Credit Manager and unknown admins may not', async () => {
    for (const a of [OPS, COMPLIANCE, IAM]) expect({ a, status: (await get(a, '/admin/audit-log?pageSize=1')).status }).toEqual({ a, status: 200 });
    const credit = await get(CREDIT, '/admin/audit-log');
    expect({ status: credit.status, code: credit.body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    const none = await get(null, '/admin/audit-log');
    expect({ status: none.status, code: none.body.code }).toEqual({ status: 403, code: 'ADMIN_UNKNOWN' });
  });
});

describe('GET /admin/audit-log/actions', () => {
  it('is the catalog union the actions in the table, by label, without duplicates', async () => {
    const code = `ZZ_TEST_${token().toUpperCase()}`;
    await ctx.app.get(AuditService).write({ actorType: ActorType.SYSTEM, action: code });
    const r = await get(OPS, '/admin/audit-log/actions');
    expect(r.status).toBe(200);
    const actions = r.body.actions as Array<{ code: string; label: string }>;
    expect(actions.find((a) => a.code === 'CUSTOMER_STATUS_CHANGED')).toEqual({ code: 'CUSTOMER_STATUS_CHANGED', label: 'Customer status changed' });
    expect(actions.find((a) => a.code === 'AUDIT_LOG_EXPORTED')).toBeDefined(); // catalog, even if never written yet
    expect(actions.find((a) => a.code === code)?.label).toMatch(/^Zz test/);
    expect(new Set(actions.map((a) => a.code)).size).toBe(actions.length);
    const labels = actions.map((a) => a.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });
  it('403 without audit.view', async () => {
    expect((await get(CREDIT, '/admin/audit-log/actions')).status).toBe(403);
  });
});

describe('GET /admin/audit-log/export.csv', () => {
  const raw = (admin: string, path: string) =>
    fetch(`${ctx.base}${path}`, { headers: { 'x-admin-id': admin } }).then(async (res) => ({ status: res.status, headers: res.headers, text: await res.text() }));

  it('Compliance downloads the filtered rows as CSV, and the export itself is audited', async () => {
    const { c, reason } = await seeded();
    const r = await raw(COMPLIANCE, `/admin/audit-log/export.csv?${scope(c.id)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/^text\/csv; charset=utf-8/);
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="audit-log-\d{8}\.csv"$/);
    expect(r.headers.get('x-export-truncated')).toBeNull();
    const lines = r.text.trimEnd().split('\r\n');
    expect(lines[0]).toBe('id,createdAt,actorType,actorId,actorName,action,customerId,customerNumber,reason,metadata');
    expect(lines).toHaveLength(4); // header + 3 rows
    expect(lines[1]).toContain(',SYSTEM,'); // newest first
    expect(lines[3]).toContain(`,adm-priya-menon,Priya Menon,CUSTOMER_STATUS_CHANGED,${c.id},NX`);
    expect(lines[3]).toContain(reason);

    const exported = await ctx.prisma.auditLogEntry.findFirstOrThrow({
      where: { action: 'AUDIT_LOG_EXPORTED', metadata: { path: ['filters', 'customerId'], equals: c.id } },
    });
    expect(exported).toMatchObject({ actorType: 'ADMIN', actorId: COMPLIANCE, customerId: null });
    expect(exported.metadata).toMatchObject({ rowCount: 3, truncated: false, adminId: COMPLIANCE, role: 'COMPLIANCE_OFFICER' });
  });

  it('Operations (audit.view, not audit.export) gets 403 PERMISSION_DENIED and nothing is audited', async () => {
    const { c } = await seeded();
    const res = await adminCall(ctx, OPS, 'GET', `/admin/audit-log/export.csv?${scope(c.id)}`);
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await ctx.prisma.auditLogEntry.count({ where: { action: 'AUDIT_LOG_EXPORTED', metadata: { path: ['filters', 'customerId'], equals: c.id } } })).toBe(0);
  });

  it('applies the same filters as the list and rejects malformed ones with 400', async () => {
    const { c } = await seeded();
    const r = await raw(COMPLIANCE, `/admin/audit-log/export.csv?${scope(c.id)}&actorType=CUSTOMER`);
    expect(r.text.trimEnd().split('\r\n')).toHaveLength(2);
    expect((await raw(COMPLIANCE, '/admin/audit-log/export.csv?actorType=ROBOT')).status).toBe(400);
  });
});
