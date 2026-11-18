/**
 * Fail-closed permission test generated from TD §4.2 (§9.3):
 *  1. the routes registered under /admin and /sandbox equal the table exactly;
 *  2. every route refuses a missing header, an unknown name and a SUSPENDED admin
 *     with 403 ADMIN_UNKNOWN;
 *  3. every seeded role lacking all of a route's permissions gets 403
 *     PERMISSION_DENIED, and every role holding one is not refused with 403;
 *  4. the role matrix in the database equals the code constant, boot after boot.
 * Real AppModule, real DB. The undecorated-handler case lives in admin-rbac.int.spec.ts.
 */
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { adminCall, useIntApp } from '../../test-support/int-harness';
import { AdminBootstrapService } from '../customer-identity/admin-rbac/admin-bootstrap.service';
import { ADMIN_ROLES } from '../customer-identity/admin-rbac/rbac.constants';
import { ANY_ADMIN, REQUIRED_PERMISSIONS } from '../customer-identity/admin-rbac/require-permission.decorator';

jest.setTimeout(240_000);
const ctx = useIntApp();

const ANY = '*any-admin*';

/** TD §4.2, verbatim as data. `:p` stands for any path parameter. */
const TABLE: Array<[string, string, string[]]> = [
  ['GET', '/admin/me', [ANY]],
  ['GET', '/admin/nav-counts', [ANY]],
  ['GET', '/admin/dashboard', ['dashboard.view']],
  ['GET', '/admin/customers', ['customers.view']],
  ['GET', '/admin/customers/:p', ['customers.view']],
  ['GET', '/admin/customers/:p/holdings', ['customers.view']],
  ['GET', '/admin/customers/:p/kyc', ['customers.view']],
  ['POST', '/admin/customers/:p/status', ['customers.status', 'customers.close']],
  ['GET', '/admin/accounts', ['accounts.view']],
  ['GET', '/admin/accounts/:p', ['accounts.view']],
  ['GET', '/admin/accounts/:p/postings', ['accounts.view']],
  ['GET', '/admin/payments', ['transactions.view']],
  ['GET', '/admin/payments/:p', ['transactions.view']],
  ['GET', '/admin/ledger', ['transactions.view']],
  ['GET', '/admin/ledger/:p', ['transactions.view']],
  ['GET', '/admin/cards', ['cards.view']],
  ['GET', '/admin/cards/:p', ['cards.view']],
  ['GET', '/admin/loans', ['loans.view']],
  ['GET', '/admin/loans/aging', ['loans.view']],
  ['GET', '/admin/loans/:p', ['loans.view']],
  ['GET', '/admin/deposits', ['deposits.view']],
  ['GET', '/admin/deposits/:p', ['deposits.view']],
  ['GET', '/admin/kyc/queue', ['kyc.review']],
  ['GET', '/admin/kyc/:p', ['kyc.review']],
  ['POST', '/admin/kyc/:p/approve', ['kyc.review']],
  ['POST', '/admin/kyc/:p/reject', ['kyc.review']],
  ['POST', '/admin/kyc/:p/request-info', ['kyc.review']],
  ['GET', '/admin/applications', ['loans.approve', 'cards.approve']],
  ['GET', '/admin/applications/:p', ['loans.approve', 'cards.approve']],
  ['POST', '/admin/applications/:p/start-review', ['loans.approve', 'cards.approve']],
  ['POST', '/admin/applications/:p/approve', ['loans.approve', 'cards.approve']],
  ['POST', '/admin/applications/:p/decline', ['loans.approve', 'cards.approve']],
  ['GET', '/admin/roles', ['users.manage']],
  ['GET', '/admin/users', ['users.manage']],
  ['POST', '/admin/users', ['users.manage']],
  ['POST', '/admin/users/:p/role', ['users.manage']],
  ['POST', '/admin/users/:p/suspend', ['users.manage']],
  ['POST', '/admin/users/:p/reactivate', ['users.manage']],
  ['GET', '/admin/audit-log', ['audit.view']],
  ['GET', '/admin/audit-log/actions', ['audit.view']],
  ['GET', '/admin/audit-log/export.csv', ['audit.export']],
  ['POST', '/sandbox/clock/advance', ['sandbox.control']],
  ['POST', '/sandbox/run-jobs', ['sandbox.control']],
];

interface Route {
  method: string;
  path: string;
  permissions: string[];
}

const key = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

function enumerate(): Route[] {
  const reflector = ctx.app.get(Reflector);
  const out: Route[] = [];
  for (const mod of ctx.app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as (new (...a: never[]) => unknown) | null;
      if (!cls) continue;
      const base = Reflect.getMetadata(PATH_METADATA, cls) as string | string[] | undefined;
      const bases = base === undefined ? [''] : Array.isArray(base) ? base : [base];
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const handler = (cls.prototype as Record<string, unknown>)[name] as (...a: never[]) => unknown;
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
        const subs = sub === undefined ? [''] : Array.isArray(sub) ? sub : [sub];
        const targets = [handler, cls];
        const anyAdmin = reflector.getAllAndOverride<boolean>(ANY_ADMIN, targets);
        const required = reflector.getAllAndOverride<string[] | undefined>(REQUIRED_PERMISSIONS, targets) ?? [];
        for (const b of bases)
          for (const s of subs) {
            const path = `/${[b, s].join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, ':p');
            if (/^\/(admin|sandbox)(\/|$)/.test(path) && !/it-fail-closed/.test(path)) {
              out.push({ method: RequestMethod[method], path, permissions: anyAdmin ? [ANY] : [...required] });
            }
          }
      }
    }
  }
  return out;
}

const SEEDED = ADMIN_ROLES.map((r) => ({ role: r, adminId: { OPERATIONS_MANAGER: 'adm-priya-menon', COMPLIANCE_OFFICER: 'adm-neha-kulkarni', CREDIT_MANAGER: 'adm-karan-malhotra', PRODUCT_MANAGER: 'adm-rhea-kapadia', IAM_ADMINISTRATOR: 'adm-vivek-rao' }[r.code]! }));

const concrete = (path: string) => path.replace(/:p/g, path.startsWith('/admin/users') ? 'adm-nobody-here' : randomUUID());

describe('route table (TD §4.2)', () => {
  it('the registered /admin and /sandbox routes equal the table exactly (method, path, permissions)', () => {
    const actual = enumerate()
      .map((r) => `${key(r)} -> ${[...r.permissions].sort().join('|')}`)
      .sort();
    const expected = TABLE.map(([m, p, perms]) => `${m} ${p} -> ${[...perms].sort().join('|')}`).sort();
    expect({ missing: expected.filter((e) => !actual.includes(e)), unexpected: actual.filter((a) => !expected.includes(a)) }).toEqual({ missing: [], unexpected: [] });
  });

  it('there is no PUT, PATCH or DELETE anywhere under /admin', () => {
    expect(enumerate().filter((r) => r.path.startsWith('/admin') && ['PUT', 'PATCH', 'DELETE'].includes(r.method))).toEqual([]);
  });
});

describe('every route is fail-closed (TD §9.3 item 3)', () => {
  let suspendedId: string;
  beforeAll(async () => {
    const tag = randomUUID().slice(0, 8);
    const s = await ctx.prisma.adminUser.create({
      data: { id: `adm-it-perm-${tag}`, name: `It Perm ${tag}`, loginKey: `it perm ${tag}`, roleCode: 'IAM_ADMINISTRATOR', status: 'SUSPENDED' },
    });
    suspendedId = s.id;
  });

  it.each(TABLE.map(([m, p, perms]) => [m, p, perms] as const))('%s %s', async (method, path, perms) => {
    const url = concrete(path);
    const body = method === 'POST' ? {} : undefined;

    // 403 ADMIN_UNKNOWN: no header, an unknown name, a suspended admin
    for (const who of [null, 'Playwright Nobody', suspendedId]) {
      const r = await adminCall(ctx, who, method, url, body);
      expect({ who, status: r.status, code: r.body?.code }).toEqual({ who, status: 403, code: 'ADMIN_UNKNOWN' });
    }

    for (const { role, adminId } of SEEDED) {
      const holds = perms.includes(ANY) || perms.some((p) => (role.permissions as string[]).includes(p));
      if (!holds) {
        const r = await adminCall(ctx, adminId, method, url, body);
        expect({ role: role.code, status: r.status, code: r.body?.code }).toEqual({ role: role.code, status: 403, code: 'PERMISSION_DENIED' });
      } else if (!path.startsWith('/sandbox/')) {
        // A holder gets past the guard (the request itself may be 400/404/422 for the dummy id; running the sandbox jobs once per role is skipped).
        const r = await adminCall(ctx, adminId, method, url, body);
        expect({ role: role.code, status: r.status }).not.toEqual({ role: role.code, status: 403 });
      }
    }
  });
});

describe('role matrix in the database equals the code constant (TD §9.3 item 5)', () => {
  it('after booting the bootstrap again, roles still equal ADMIN_ROLES', async () => {
    await ctx.app.get(AdminBootstrapService).onModuleInit();
    await ctx.app.get(AdminBootstrapService).onModuleInit();
    const rows = await ctx.prisma.adminRole.findMany({ where: { code: { in: ADMIN_ROLES.map((r) => r.code) } } });
    const byCode = new Map(rows.map((r) => [r.code, r]));
    for (const r of ADMIN_ROLES) {
      expect({ code: r.code, name: byCode.get(r.code)?.name, permissions: [...(byCode.get(r.code)?.permissions ?? [])].sort() }).toEqual({
        code: r.code,
        name: r.name,
        permissions: [...r.permissions].sort(),
      });
    }
  });
});
