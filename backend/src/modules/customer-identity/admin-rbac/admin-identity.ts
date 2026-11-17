import { ForbiddenException } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WriteAuditEntryInput } from '../audit/audit.service';
import { loginKeyFor } from './rbac.constants';

/** The resolved admin on `req.admin` (ADR-0026 §6). */
export interface AdminContext {
  id: string;
  name: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
}

export const ADMIN_HEADER = 'x-admin-id';

export const adminUnknown = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: 'ADMIN_UNKNOWN',
    message: 'We don’t recognise that name. Use one of the sandbox admin names.',
  });

export const permissionDenied = (message = 'Your admin role doesn’t allow this action.') =>
  new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'PERMISSION_DENIED', message });

/**
 * Resolves the `x-admin-id` header to an ACTIVE AdminUser: exact id first,
 * then the normalised name (ADR-0026 §5). Missing, unknown or SUSPENDED →
 * 403 ADMIN_UNKNOWN. Nothing is auto-created and there is no fallback user.
 *
 * Phase 1: name-based sign-in is not authentication (pre-production checklist
 * §1). Moving to Keycloak changes only this resolution step.
 */
export async function resolveAdmin(prisma: PrismaService, header: unknown): Promise<AdminContext> {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string' || !raw.trim()) throw adminUnknown();
  const user =
    (await prisma.adminUser.findUnique({ where: { id: raw.trim() } })) ??
    (await prisma.adminUser.findUnique({ where: { loginKey: loginKeyFor(raw) } }));
  if (!user || user.status !== 'ACTIVE') throw adminUnknown();
  const role = await prisma.adminRole.findUnique({ where: { code: user.roleCode } });
  if (!role) throw adminUnknown();
  return { id: user.id, name: user.name, roleCode: role.code, roleName: role.name, permissions: [...role.permissions] };
}

/** Resolves once per request and caches the result on `req.admin`. */
export async function adminForRequest(prisma: PrismaService, req: { admin?: AdminContext; headers: Record<string, unknown> }) {
  if (!req.admin) req.admin = await resolveAdmin(prisma, req.headers[ADMIN_HEADER]);
  return req.admin;
}

/**
 * Audit fields for an admin action (ADR-0026 §7, TD §9.1 item 4):
 * actorType ADMIN, actorId = AdminUser.id, and `{ adminId, role }` merged
 * into the action's own metadata.
 */
export function adminAudit(
  admin: AdminContext,
  entry: Omit<WriteAuditEntryInput, 'actorType' | 'actorId' | 'metadata'> & { metadata?: Record<string, unknown> },
): WriteAuditEntryInput {
  return {
    ...entry,
    actorType: ActorType.ADMIN,
    actorId: admin.id,
    metadata: { ...(entry.metadata ?? {}), adminId: admin.id, role: admin.roleCode } as WriteAuditEntryInput['metadata'],
  };
}
