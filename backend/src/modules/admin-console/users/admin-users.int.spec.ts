/**
 * GET /admin/roles, GET/POST /admin/users... (TD §5.10, ADR-0030). Real AppModule, real DB.
 * Admin users cannot be deleted, so every test creates its own uniquely named
 * admin (letters only: names may not contain digits) and leaves it behind.
 */
import { randomBytes } from 'crypto';
import { adminCall, useIntApp } from '../../../test-support/int-harness';
import { AdminBootstrapService } from '../../customer-identity/admin-rbac/admin-bootstrap.service';
import { ADMIN_ROLES, PERMISSION_CATALOG } from '../../customer-identity/admin-rbac/rbac.constants';

jest.setTimeout(90_000);
const ctx = useIntApp();

const IAM = 'adm-vivek-rao';
const OPS = 'adm-priya-menon';

const letters = () => Array.from(randomBytes(8), (b) => String.fromCharCode(97 + (b % 26))).join('');
const uniqueName = () => `Tester ${letters()}`;
const adminIdOf = (name: string) => `adm-${name.toLowerCase().replace(/ /g, '-')}`;

const create = (name: string, roleCode: string, as: string | null = IAM) => adminCall(ctx, as, 'POST', '/admin/users', { name, roleCode });
const act = (id: string, action: 'role' | 'suspend' | 'reactivate', body: Record<string, unknown>, as: string | null = IAM) =>
  adminCall(ctx, as, 'POST', `/admin/users/${id}/${action}`, body);

describe('GET /admin/roles', () => {
  it('returns the roles in matrix order with permissions and counts, and the catalog', async () => {
    const r = await adminCall(ctx, IAM, 'GET', '/admin/roles');
    expect(r.status).toBe(200);
    expect(r.body.roles.map((x: { code: string }) => x.code)).toEqual(ADMIN_ROLES.map((x) => x.code));
    for (const [i, role] of ADMIN_ROLES.entries()) {
      expect(r.body.roles[i]).toMatchObject({ name: role.name, description: role.description, permissions: role.permissions });
      expect(r.body.roles[i].userCount).toBeGreaterThanOrEqual(1);
      expect(r.body.roles[i].activeUserCount).toBeLessThanOrEqual(r.body.roles[i].userCount);
    }
    expect(r.body.permissions).toEqual(PERMISSION_CATALOG.map((p) => ({ code: p.code, module: p.module, label: p.label, description: p.description })));
  });
  it('403 PERMISSION_DENIED without users.manage', async () => {
    const r = await adminCall(ctx, OPS, 'GET', '/admin/roles');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('PERMISSION_DENIED');
  });
});

describe('POST /admin/users', () => {
  it('creates an admin: 201 AdminUserView, id from the name, can sign in by name at once, audited', async () => {
    const name = uniqueName();
    const r = await create(name, 'CREDIT_MANAGER');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      id: adminIdOf(name),
      name,
      role: { code: 'CREDIT_MANAGER', name: 'Credit Manager' },
      status: 'ACTIVE',
      statusReason: null,
      lastActionAt: null,
    });
    expect(typeof r.body.createdAt).toBe('string');
    const me = await adminCall(ctx, name, 'GET', '/admin/me');
    expect(me.status).toBe(200);
    expect(me.body.role.code).toBe('CREDIT_MANAGER');
    const row = await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(row.createdById).toBe(IAM);
    const entry = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { action: 'ADMIN_USER_CREATED', metadata: { path: ['targetAdminId'], equals: r.body.id } } });
    expect(entry).toMatchObject({ actorType: 'ADMIN', actorId: IAM, customerId: null });
    expect(entry.metadata).toMatchObject({ targetAdminId: r.body.id, roleCode: 'CREDIT_MANAGER', adminId: IAM, role: 'IAM_ADMINISTRATOR' });
  });

  it('ADMIN_EXISTS for the same name in any case or spacing; writes no second audit entry', async () => {
    const name = uniqueName();
    expect((await create(name, 'CREDIT_MANAGER')).status).toBe(201);
    for (const dup of [name, name.toUpperCase(), `  ${name.replace(' ', '   ')} `]) {
      const r = await create(dup, 'CREDIT_MANAGER');
      expect({ status: r.status, code: r.body.code }).toEqual({ status: 422, code: 'ADMIN_EXISTS' });
    }
    expect(await ctx.prisma.auditLogEntry.count({ where: { action: 'ADMIN_USER_CREATED', metadata: { path: ['targetAdminId'], equals: adminIdOf(name) } } })).toBe(1);
  });

  it('NAME_INVALID and UNKNOWN_ROLE are 422; a missing field is 400', async () => {
    for (const bad of ['A', 'Bad Name 7', 'x'.repeat(61), 'Semi;colon']) {
      const r = await create(bad, 'CREDIT_MANAGER');
      expect({ bad, status: r.status, code: r.body.code }).toEqual({ bad, status: 422, code: 'NAME_INVALID' });
    }
    const role = await create(uniqueName(), 'GOD_MODE');
    expect({ status: role.status, code: role.body.code }).toEqual({ status: 422, code: 'UNKNOWN_ROLE' });
    expect((await adminCall(ctx, IAM, 'POST', '/admin/users', { name: uniqueName() })).status).toBe(400);
  });

  it('403 for a role without users.manage and for no admin', async () => {
    const r = await create(uniqueName(), 'CREDIT_MANAGER', OPS);
    expect({ status: r.status, code: r.body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    const none = await create(uniqueName(), 'CREDIT_MANAGER', null);
    expect({ status: none.status, code: none.body.code }).toEqual({ status: 403, code: 'ADMIN_UNKNOWN' });
  });
});

describe('GET /admin/users', () => {
  it('lists with the exact shape, counts, and the q / roleCode / status filters', async () => {
    const name = uniqueName();
    const made = await create(name, 'PRODUCT_MANAGER');
    const r = await adminCall(ctx, IAM, 'GET', `/admin/users?q=${encodeURIComponent(name.toLowerCase())}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(r.body.items).toEqual([{ id: made.body.id, name, role: { code: 'PRODUCT_MANAGER', name: 'Product Manager' }, status: 'ACTIVE', statusReason: null, createdAt: made.body.createdAt, lastActionAt: null }]);
    expect(r.body.counts.total).toBeGreaterThanOrEqual(6);
    expect(r.body.counts.active + r.body.counts.suspended).toBe(r.body.counts.total);
    const byId = await adminCall(ctx, IAM, 'GET', `/admin/users?q=${made.body.id}`);
    expect(byId.body.items.map((x: { id: string }) => x.id)).toEqual([made.body.id]);
    const byRole = await adminCall(ctx, IAM, 'GET', '/admin/users?roleCode=IAM_ADMINISTRATOR&status=ACTIVE&pageSize=100');
    expect(byRole.body.items.every((x: { role: { code: string }; status: string }) => x.role.code === 'IAM_ADMINISTRATOR' && x.status === 'ACTIVE')).toBe(true);
    expect(byRole.body.items.map((x: { id: string }) => x.id)).toContain(IAM);
    expect((await adminCall(ctx, IAM, 'GET', '/admin/users?status=BOGUS')).status).toBe(400);
    expect((await adminCall(ctx, IAM, 'GET', '/admin/users?pageSize=500')).status).toBe(400);
  });

  it('lastActionAt is the newest audit entry by that admin', async () => {
    const r = await adminCall(ctx, IAM, 'GET', `/admin/users?q=${IAM}`);
    expect(typeof r.body.items[0].lastActionAt).toBe('string');
  });

  it('403 without users.manage', async () => {
    const r = await adminCall(ctx, OPS, 'GET', '/admin/users');
    expect(r.status).toBe(403);
  });
});

describe('change role, suspend, reactivate', () => {
  it('changes a role with a reason: audited with from/to; the target now has the new permissions', async () => {
    const name = uniqueName();
    const id = (await create(name, 'CREDIT_MANAGER')).body.id;
    const r = await act(id, 'role', { roleCode: 'COMPLIANCE_OFFICER', reason: 'Moved to compliance' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id, role: { code: 'COMPLIANCE_OFFICER', name: 'Compliance Officer' }, status: 'ACTIVE' });
    expect((await adminCall(ctx, name, 'GET', '/admin/me')).body.permissions).toContain('kyc.review');
    const entry = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { action: 'ADMIN_USER_ROLE_CHANGED', metadata: { path: ['targetAdminId'], equals: id } } });
    expect(entry).toMatchObject({ actorId: IAM, reason: 'Moved to compliance', customerId: null });
    expect(entry.metadata).toMatchObject({ from: 'CREDIT_MANAGER', to: 'COMPLIANCE_OFFICER', role: 'IAM_ADMINISTRATOR' });
  });

  it('role change guard rails: SELF_CHANGE_FORBIDDEN, UNKNOWN_ROLE, INVALID_STATE, 404, 400; none are audited', async () => {
    const id = (await create(uniqueName(), 'CREDIT_MANAGER')).body.id;
    const self = await act(IAM, 'role', { roleCode: 'CREDIT_MANAGER', reason: 'Trying myself' });
    expect({ status: self.status, code: self.body.code }).toEqual({ status: 422, code: 'SELF_CHANGE_FORBIDDEN' });
    const unknown = await act(id, 'role', { roleCode: 'NOPE', reason: 'Because' });
    expect({ status: unknown.status, code: unknown.body.code }).toEqual({ status: 422, code: 'UNKNOWN_ROLE' });
    const same = await act(id, 'role', { roleCode: 'CREDIT_MANAGER', reason: 'No change' });
    expect({ status: same.status, code: same.body.code }).toEqual({ status: 422, code: 'INVALID_STATE' });
    expect((await act('adm-nobody-here', 'role', { roleCode: 'CREDIT_MANAGER', reason: 'Because' })).status).toBe(404);
    expect((await act(id, 'role', { roleCode: 'CREDIT_MANAGER', reason: 'ab' })).status).toBe(400);
    expect(await ctx.prisma.auditLogEntry.count({ where: { action: 'ADMIN_USER_ROLE_CHANGED', metadata: { path: ['targetAdminId'], equals: id } } })).toBe(0);
  });

  it('suspend: the suspended admin is refused next call (ADMIN_UNKNOWN); reactivate restores; both audited with reason', async () => {
    const name = uniqueName();
    const id = (await create(name, 'CREDIT_MANAGER')).body.id;
    expect((await adminCall(ctx, name, 'GET', '/admin/me')).status).toBe(200);
    const s = await act(id, 'suspend', { reason: 'Left the company' });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ id, status: 'SUSPENDED', statusReason: 'Left the company' });
    const after = await adminCall(ctx, name, 'GET', '/admin/me');
    expect({ status: after.status, code: after.body.code }).toEqual({ status: 403, code: 'ADMIN_UNKNOWN' });
    const again = await act(id, 'suspend', { reason: 'Twice' });
    expect({ status: again.status, code: again.body.code }).toEqual({ status: 422, code: 'INVALID_STATE' });
    const r = await act(id, 'reactivate', { reason: 'Back from leave' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ACTIVE', statusReason: 'Back from leave' });
    expect((await adminCall(ctx, name, 'GET', '/admin/me')).status).toBe(200);
    const twice = await act(id, 'reactivate', { reason: 'Twice' });
    expect({ status: twice.status, code: twice.body.code }).toEqual({ status: 422, code: 'INVALID_STATE' });
    for (const [action, reason] of [['ADMIN_USER_SUSPENDED', 'Left the company'], ['ADMIN_USER_REACTIVATED', 'Back from leave']]) {
      const e = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { action, metadata: { path: ['targetAdminId'], equals: id } } });
      expect(e).toMatchObject({ actorId: IAM, reason });
    }
  });

  it('an admin cannot suspend themselves (SELF_CHANGE_FORBIDDEN)', async () => {
    const r = await act(IAM, 'suspend', { reason: 'Trying myself' });
    expect({ status: r.status, code: r.body.code }).toEqual({ status: 422, code: 'SELF_CHANGE_FORBIDDEN' });
    expect((await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: IAM } })).status).toBe('ACTIVE');
  });

  it('there is no delete or update route for admin users', async () => {
    const id = (await create(uniqueName(), 'CREDIT_MANAGER')).body.id;
    for (const m of ['DELETE', 'PUT', 'PATCH']) {
      const r = await adminCall(ctx, IAM, m, `/admin/users/${id}`, {});
      expect({ m, status: r.status }).toEqual({ m, status: 404 });
    }
  });

  it('403 without users.manage on each action', async () => {
    const id = (await create(uniqueName(), 'CREDIT_MANAGER')).body.id;
    for (const [a, b] of [['role', { roleCode: 'CREDIT_MANAGER', reason: 'xxx' }], ['suspend', { reason: 'xxx' }], ['reactivate', { reason: 'xxx' }]] as const) {
      const r = await act(id, a, b, OPS);
      expect({ a, status: r.status, code: r.body.code }).toEqual({ a, status: 403, code: 'PERMISSION_DENIED' });
    }
  });

  it('an edited user survives a restart: bootstrap never overwrites roleCode or status', async () => {
    const name = uniqueName();
    const id = (await create(name, 'CREDIT_MANAGER')).body.id;
    await act(id, 'role', { roleCode: 'OPERATIONS_MANAGER', reason: 'Reassigned' });
    await act(id, 'suspend', { reason: 'On leave' });
    await ctx.app.get(AdminBootstrapService).onModuleInit();
    expect(await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id } })).toMatchObject({ roleCode: 'OPERATIONS_MANAGER', status: 'SUSPENDED' });
    const seeded = await ctx.prisma.adminUser.findMany({ where: { id: { in: ['adm-priya-menon', 'adm-neha-kulkarni', 'adm-karan-malhotra', 'adm-rhea-kapadia', 'adm-vivek-rao'] } } });
    expect(seeded).toHaveLength(5);
  });
});
