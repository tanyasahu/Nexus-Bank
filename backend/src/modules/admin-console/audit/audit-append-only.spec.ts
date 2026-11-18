/**
 * The audit log is append-only at four layers (ADR-0005, ADR-0031 §2; TD §9.4):
 * no mutating route, no mutating call in the source, no mutating AuditService
 * method, and a database trigger. Boots the real AppModule for the route and
 * trigger checks.
 */
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { ActorType } from '@prisma/client';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { useIntApp } from '../../../test-support/int-harness';
import { AuditService } from '../../customer-identity/audit/audit.service';

jest.setTimeout(60_000);
const ctx = useIntApp();

const SRC = join(__dirname, '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

interface RouteInfo {
  method: string;
  path: string;
}

function allRoutes(container: ModulesContainer): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const mod of container.values()) {
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as (new (...a: never[]) => unknown) | null;
      if (!cls) continue;
      const base = Reflect.getMetadata(PATH_METADATA, cls) as string | string[] | undefined;
      const bases = base === undefined ? [''] : Array.isArray(base) ? base : [base];
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const handler = (cls.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
        const subs = sub === undefined ? [''] : Array.isArray(sub) ? sub : [sub];
        for (const b of bases) for (const s of subs) out.push({ method: RequestMethod[method], path: `/${[b, s].join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '') });
      }
    }
  }
  return out;
}

describe('audit log is append-only', () => {
  it('no PUT, PATCH or DELETE route exists under /admin (and none at all for /admin/audit-log)', () => {
    const routes = allRoutes(ctx.app.get(ModulesContainer));
    expect(routes.length).toBeGreaterThan(20);
    const admin = routes.filter((r) => r.path === '/admin' || r.path.startsWith('/admin/'));
    expect(admin.length).toBeGreaterThan(5);
    expect(admin.filter((r) => ['PUT', 'PATCH', 'DELETE'].includes(r.method))).toEqual([]);
    const audit = routes.filter((r) => r.path.startsWith('/admin/audit-log'));
    expect(audit.map((r) => `${r.method} ${r.path}`).sort()).toEqual(['GET /admin/audit-log', 'GET /admin/audit-log/actions', 'GET /admin/audit-log/export.csv']);
  });

  it('nothing in backend/src updates, deletes or upserts AuditLogEntry rows', () => {
    // Built from parts so this file does not match its own pattern.
    const verbs = ['update', 'updateMany', 'delete', 'deleteMany', 'upsert'].join('|');
    const pattern = new RegExp(`auditLogEntry\\s*\\.\\s*(${verbs})\\b`);
    const offenders = sourceFiles(SRC).filter((f) => pattern.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('AuditService exposes no update, delete, remove or upsert method', () => {
    const methods = Object.getOwnPropertyNames(AuditService.prototype).filter((n) => n !== 'constructor');
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.filter((n) => /^(update|delete|remove|upsert)/i.test(n))).toEqual([]);
  });

  it('the database refuses UPDATE and DELETE on audit_log_entries (trigger)', async () => {
    const entry = await ctx.app.get(AuditService).write({ actorType: ActorType.SYSTEM, action: 'APPEND_ONLY_PROBE' });
    await expect(ctx.prisma.$executeRaw`UPDATE audit_log_entries SET reason = 'tampered' WHERE id = ${entry.id}`).rejects.toThrow(/audit_log_entries is append-only/);
    await expect(ctx.prisma.$executeRaw`DELETE FROM audit_log_entries WHERE id = ${entry.id}`).rejects.toThrow(/audit_log_entries is append-only/);
    const still = await ctx.prisma.auditLogEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect(still.reason).toBeNull();
  });
});
