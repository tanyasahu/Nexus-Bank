/**
 * [B1] Admin RBAC foundation (ADR-0026; cards-loans-deposits technical-design
 * §9.1, §13 "[B1] RBAC"), through the HTTP layer against the real DB.
 * Application-review scoping (§5.6) is Phase B and tested with those routes.
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { adminCall, useIntApp } from '../../../test-support/int-harness';
import { ADMIN_ROLES } from './rbac.constants';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';

jest.setTimeout(60_000);

/** Deliberately undecorated: the fail-closed rule must refuse it (ADR-0026 §6). */
@Controller('admin/it-fail-closed')
@UseGuards(AdminRoleGuard)
class UndecoratedAdminController {
  @Get()
  open() {
    return { reached: true };
  }
}

@Controller('sandbox/it-fail-closed')
class UndecoratedSandboxController {
  @Get()
  open() {
    return { reached: true };
  }
}

const ctx = useIntApp([UndecoratedAdminController, UndecoratedSandboxController]);

const KARAN = 'Karan Malhotra'; // Credit Manager
const NEHA = 'Neha Kulkarni'; // Compliance Officer
const PRIYA = 'Priya Menon'; // Operations Manager

async function suspendedAdmin() {
  const tag = randomUUID().slice(0, 8);
  return ctx.prisma.adminUser.create({
    data: { id: `adm-it-suspended-${tag}`, name: `It Suspended ${tag}`, loginKey: `it suspended ${tag}`, roleCode: 'COMPLIANCE_OFFICER', status: 'SUSPENDED' },
  });
}

/** A customer with a KYC submission awaiting review. */
async function pendingKyc() {
  const tag = randomUUID().replace(/-/g, '').slice(0, 12);
  const c = await ctx.prisma.customer.create({
    data: {
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `8${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: 'Rbac',
      lastName: `Test${tag.slice(0, 4)}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'PENDING_REVIEW',
    },
  });
  const s = await ctx.prisma.kycSubmission.create({
    data: {
      customerId: c.id,
      step: 'review',
      personalInfo: { dob: '1990-01-01' },
      address: { line1: '1 Test Street', city: 'Pune', pincode: '411001' },
      documents: { panNumber: 'ABCPE1234F' },
      status: 'PENDING_REVIEW',
    },
  });
  return { customerId: c.id, submissionId: s.id };
}

describe('Seeded roles and admin users (ADR-0026 §3–4)', () => {
  it('seeds the five roles with exactly the code constant permissions (Module 06 matrix, TD §4.1)', async () => {
    const roles = await ctx.prisma.adminRole.findMany({ orderBy: { code: 'asc' } });
    const byCode = Object.fromEntries(roles.map((r) => [r.code, { name: r.name, permissions: [...r.permissions].sort() }]));
    // Other suites leave their own test roles behind (IT_*); compare only the five seeded ones.
    const seeded = Object.fromEntries(ADMIN_ROLES.map((r) => [r.code, byCode[r.code]]));
    expect(seeded).toEqual(Object.fromEntries(ADMIN_ROLES.map((r) => [r.code, { name: r.name, permissions: [...r.permissions].sort() }])));
    expect(byCode.OPERATIONS_MANAGER.permissions).toEqual(expect.arrayContaining(['customers.close', 'transactions.view']));
    expect(byCode.COMPLIANCE_OFFICER.permissions).toEqual(expect.arrayContaining(['kyc.review', 'audit.export']));
    expect(byCode.OPERATIONS_MANAGER.permissions).not.toContain('audit.export');
  });

  it('seeds one ACTIVE admin per role', async () => {
    const users = await ctx.prisma.adminUser.findMany({ where: { id: { in: ['adm-priya-menon', 'adm-neha-kulkarni', 'adm-karan-malhotra', 'adm-rhea-kapadia', 'adm-vivek-rao'] } } });
    expect(users.map((u) => [u.id, u.name, u.loginKey, u.roleCode, u.status]).sort()).toEqual([
      ['adm-karan-malhotra', 'Karan Malhotra', 'karan malhotra', 'CREDIT_MANAGER', 'ACTIVE'],
      ['adm-neha-kulkarni', 'Neha Kulkarni', 'neha kulkarni', 'COMPLIANCE_OFFICER', 'ACTIVE'],
      ['adm-priya-menon', 'Priya Menon', 'priya menon', 'OPERATIONS_MANAGER', 'ACTIVE'],
      ['adm-rhea-kapadia', 'Rhea Kapadia', 'rhea kapadia', 'PRODUCT_MANAGER', 'ACTIVE'],
      ['adm-vivek-rao', 'Vivek Rao', 'vivek rao', 'IAM_ADMINISTRATOR', 'ACTIVE'],
    ]);
  });
});

describe('GET /admin/me', () => {
  it('returns the admin, role and permissions', async () => {
    const r = await adminCall(ctx, KARAN, 'GET', '/admin/me');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      id: 'adm-karan-malhotra',
      name: 'Karan Malhotra',
      role: { code: 'CREDIT_MANAGER', name: 'Credit Manager' },
      permissions: expect.arrayContaining(['loans.approve', 'cards.approve', 'sandbox.control']),
    });
    expect(r.body.permissions).toHaveLength(ADMIN_ROLES.find((x) => x.code === 'CREDIT_MANAGER')!.permissions.length);
  });

  it('matches the name case- and space-insensitively, and also accepts the id', async () => {
    for (const header of ['  karan   MALHOTRA ', 'KARAN MALHOTRA', 'adm-karan-malhotra']) {
      const r = await adminCall(ctx, header, 'GET', '/admin/me');
      expect(r.status).toBe(200);
      expect(r.body.id).toBe('adm-karan-malhotra');
    }
  });

  it('refuses an unknown name, a missing header and a SUSPENDED admin with 403 ADMIN_UNKNOWN', async () => {
    const s = await suspendedAdmin();
    for (const header of ['Playwright Admin', 'health-check', null, s.name, s.id]) {
      const r = await adminCall(ctx, header, 'GET', '/admin/me');
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ statusCode: 403, code: 'ADMIN_UNKNOWN' });
    }
  });
});

describe('/admin/kyc/* needs kyc.review', () => {
  it('Neha Kulkarni (Compliance Officer) gets 200 on the queue; Karan Malhotra (Credit Manager) gets 403 PERMISSION_DENIED', async () => {
    const neha = await adminCall(ctx, NEHA, 'GET', '/admin/kyc/queue');
    expect(neha.status).toBe(200);
    const karan = await adminCall(ctx, KARAN, 'GET', '/admin/kyc/queue');
    expect(karan.status).toBe(403);
    expect(karan.body).toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('Karan gets 403 on every KYC route, and nothing changes', async () => {
    const k = await pendingKyc();
    const routes: Array<[string, string, unknown]> = [
      ['GET', `/admin/kyc/${k.submissionId}`, undefined],
      ['POST', `/admin/kyc/${k.submissionId}/approve`, { note: 'ok' }],
      ['POST', `/admin/kyc/${k.submissionId}/reject`, { reason: 'no' }],
      ['POST', `/admin/kyc/${k.submissionId}/request-info`, { note: 'more' }],
    ];
    for (const [method, path, body] of routes) {
      const r = await adminCall(ctx, KARAN, method, path, body);
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    expect(await ctx.prisma.kycSubmission.findUniqueOrThrow({ where: { id: k.submissionId } })).toMatchObject({ status: 'PENDING_REVIEW', reviewedBy: null });
  });

  it('an unknown name is ADMIN_UNKNOWN on KYC routes (before any permission check)', async () => {
    const r = await adminCall(ctx, 'Playwright Admin', 'GET', '/admin/kyc/queue');
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'ADMIN_UNKNOWN' });
  });
});

describe('KYC decisions are attributed to the AdminUser and role (ADR-0026 §7)', () => {
  it.each([
    ['approve', { note: 'Looks good' }, 'KYC_APPROVED', 'APPROVED'],
    ['reject', { reason: 'Blurry document' }, 'KYC_REJECTED', 'REJECTED'],
    ['request-info', { note: 'Upload address proof' }, 'KYC_ADDITIONAL_INFO_REQUESTED', 'ADDITIONAL_INFO_REQUESTED'],
  ])('%s: reviewedBy = AdminUser.id; audit actorId = AdminUser.id with metadata { adminId, role }', async (action, body, auditAction, status) => {
    const k = await pendingKyc();
    // Typed with odd spacing/case: the stored identity is still the seeded id, not the typed name.
    const r = await adminCall(ctx, ' neha  KULKARNI', 'POST', `/admin/kyc/${k.submissionId}/${action}`, body);
    expect(r.status).toBe(201);
    const s = await ctx.prisma.kycSubmission.findUniqueOrThrow({ where: { id: k.submissionId } });
    expect(s).toMatchObject({ status, reviewedBy: 'adm-neha-kulkarni' });
    const audit = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { customerId: k.customerId, action: auditAction } });
    expect(audit).toMatchObject({
      actorType: 'ADMIN',
      actorId: 'adm-neha-kulkarni',
      metadata: { submissionId: k.submissionId, adminId: 'adm-neha-kulkarni', role: 'COMPLIANCE_OFFICER' },
    });
  });
});

describe('/sandbox/* needs sandbox.control', () => {
  it('refuses a missing header, an unknown name and a SUSPENDED admin with 403 ADMIN_UNKNOWN', async () => {
    const s = await suspendedAdmin();
    for (const header of [null, 'Playwright Admin', s.name]) {
      for (const path of ['/sandbox/run-jobs', '/sandbox/clock/advance']) {
        const r = await adminCall(ctx, header, 'POST', path, {});
        expect(r.status).toBe(403);
        expect(r.body).toMatchObject({ code: 'ADMIN_UNKNOWN' });
      }
    }
  });

  it('allows a seeded admin (every role holds sandbox.control)', async () => {
    const r = await adminCall(ctx, PRIYA, 'POST', '/sandbox/run-jobs');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ranAt: expect.any(String) });
  });
});

describe('Fail closed: an /admin or /sandbox handler without @RequirePermission is refused', () => {
  it.each(['/admin/it-fail-closed', '/sandbox/it-fail-closed'])('%s → 403 for every seeded admin', async (path) => {
    for (const admin of [KARAN, NEHA, PRIYA, 'Rhea Kapadia', 'Vivek Rao']) {
      const r = await adminCall(ctx, admin, 'GET', path);
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ code: 'PERMISSION_DENIED' });
    }
  });

  it('an unknown admin on an undecorated route is still ADMIN_UNKNOWN', async () => {
    const r = await adminCall(ctx, null, 'GET', '/sandbox/it-fail-closed');
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'ADMIN_UNKNOWN' });
  });
});

describe('D2: sandbox admin actions are audited', () => {
  it('POST /sandbox/run-jobs writes SANDBOX_JOBS_RUN with the admin and ranAt', async () => {
    const r = await adminCall(ctx, PRIYA, 'POST', '/sandbox/run-jobs');
    expect(r.status).toBe(200);
    const row = await ctx.prisma.auditLogEntry.findFirstOrThrow({
      where: { action: 'SANDBOX_JOBS_RUN', actorId: 'adm-priya-menon' },
      orderBy: { createdAt: 'desc' },
    });
    expect(row.actorType).toBe('ADMIN');
    expect(row.metadata).toMatchObject({ ranAt: r.body.ranAt, adminId: 'adm-priya-menon' });
  });

  it('POST /sandbox/clock/advance writes SANDBOX_CLOCK_ADVANCED with days, hours and now (a zero advance: the shared clock is untouched)', async () => {
    const r = await adminCall(ctx, PRIYA, 'POST', '/sandbox/clock/advance', { days: 0, hours: 0 });
    expect(r.status).toBe(200);
    const row = await ctx.prisma.auditLogEntry.findFirstOrThrow({
      where: { action: 'SANDBOX_CLOCK_ADVANCED', actorId: 'adm-priya-menon' },
      orderBy: { createdAt: 'desc' },
    });
    expect(row.metadata).toMatchObject({ days: 0, hours: 0, now: r.body.now, adminId: 'adm-priya-menon' });
  });
});
