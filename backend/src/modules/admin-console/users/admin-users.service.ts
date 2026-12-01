import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminUser, AdminUserStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { BankingRuleError } from '../../banking/common/rule-error';
import { AdminContext, adminAudit } from '../../customer-identity/admin-rbac/admin-identity';
import { ADMIN_ROLES, PERMISSION_CATALOG, loginKeyFor } from '../../customer-identity/admin-rbac/rbac.constants';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { isKeycloakMode, keycloakSettings } from '../../customer-identity/auth/identity-config';
import { coded, identityUnavailable } from '../../customer-identity/auth/identity-errors';
import { KeycloakClient, KeycloakError } from '../../customer-identity/auth/keycloak.client';
import { parsePaging, parseString } from '../common/admin-query';
import { adminIdFor, keycloakUsernameFor, leavesNoIamAdmin, normaliseAdminName } from './admin-users.rules';

type Tx = Prisma.TransactionClient;

const roleName = (code: string) => ADMIN_ROLES.find((r) => r.code === code)?.name ?? code;

const selfChange = () => new BankingRuleError('SELF_CHANGE_FORBIDDEN', "You can't change your own access.");
const lastIam = () => new BankingRuleError('LAST_IAM_ADMIN', 'At least one active IAM Administrator is required.');

export interface AdminUserView {
  id: string;
  name: string;
  role: { code: string; name: string };
  status: AdminUserStatus;
  statusReason: string | null;
  createdAt: Date;
  lastActionAt: Date | null;
}

const toView = (u: AdminUser, lastActionAt: Date | null): AdminUserView => ({
  id: u.id,
  name: u.name,
  role: { code: u.roleCode, name: roleName(u.roleCode) },
  status: u.status,
  statusReason: u.statusReason,
  createdAt: u.createdAt,
  lastActionAt,
});

/** Admin users and the read-only role matrix (ADR-0030; TD §3.2, §5.10). */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly kc: KeycloakClient,
  ) {}

  // -------------------------------------------------------------- reads

  async roles() {
    const users = await this.prisma.adminUser.groupBy({ by: ['roleCode', 'status'], _count: { _all: true } });
    const count = (code: string, active?: boolean) =>
      users.filter((u) => u.roleCode === code && (active === undefined || (u.status === 'ACTIVE') === active)).reduce((s, u) => s + u._count._all, 0);
    return {
      roles: ADMIN_ROLES.map((r) => ({
        code: r.code,
        name: r.name,
        description: r.description,
        permissions: [...r.permissions],
        userCount: count(r.code),
        activeUserCount: count(r.code, true),
      })),
      permissions: PERMISSION_CATALOG.map((p) => ({ code: p.code, module: p.module, label: p.label, description: p.description })),
    };
  }

  private async lastActions(ids: string[]) {
    if (!ids.length) return new Map<string, Date>();
    const rows = await this.prisma.auditLogEntry.groupBy({ by: ['actorId'], where: { actorType: 'ADMIN', actorId: { in: ids } }, _max: { createdAt: true } });
    return new Map(rows.filter((r) => r.actorId && r._max.createdAt).map((r) => [r.actorId!, r._max.createdAt!]));
  }

  async list(q: { q?: unknown; roleCode?: unknown; status?: unknown; page?: unknown; pageSize?: unknown }) {
    const { page, pageSize, skip } = parsePaging(q, 20);
    const text = parseString(q.q, 'q');
    const roleCode = parseString(q.roleCode, 'roleCode');
    const statusRaw = parseString(q.status, 'status');
    if (roleCode && !ADMIN_ROLES.some((r) => r.code === roleCode)) throw new BadRequestException('roleCode is not a known role.');
    if (statusRaw && statusRaw !== 'ACTIVE' && statusRaw !== 'SUSPENDED') throw new BadRequestException('status must be ACTIVE or SUSPENDED.');
    const where: Prisma.AdminUserWhereInput = {
      ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { id: { contains: text, mode: 'insensitive' } }] } : {}),
      ...(roleCode ? { roleCode } : {}),
      ...(statusRaw ? { status: statusRaw as AdminUserStatus } : {}),
    };
    const [rows, total, active, suspended] = await Promise.all([
      this.prisma.adminUser.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip, take: pageSize }),
      this.prisma.adminUser.count({ where }),
      this.prisma.adminUser.count({ where: { status: 'ACTIVE' } }),
      this.prisma.adminUser.count({ where: { status: 'SUSPENDED' } }),
    ]);
    const last = await this.lastActions(rows.map((r) => r.id));
    return { items: rows.map((r) => toView(r, last.get(r.id) ?? null)), total, page, pageSize, counts: { total: active + suspended, active, suspended } };
  }

  private async view(id: string) {
    const u = await this.prisma.adminUser.findUniqueOrThrow({ where: { id } });
    return toView(u, (await this.lastActions([id])).get(id) ?? null);
  }

  // -------------------------------------------------------------- writes

  async create(admin: AdminContext, body: { name: string; roleCode: string; initialPassword?: string }) {
    const name = normaliseAdminName(body.name);
    if (!name) throw new BankingRuleError('NAME_INVALID', 'Use 2–60 letters, spaces, full stops, apostrophes or hyphens.');
    if (!ADMIN_ROLES.some((r) => r.code === body.roleCode)) throw new BankingRuleError('UNKNOWN_ROLE', 'Choose one of the existing roles.');
    const id = adminIdFor(name);
    const exists = () => new BankingRuleError('ADMIN_EXISTS', 'An admin with that name already exists.');

    // Module 07 TD §7: in keycloak mode the Keycloak user comes first, so a
    // Keycloak failure creates nothing; a failed database write deletes it again.
    let authIdentityId: string | null = null;
    if (isKeycloakMode()) {
      if (!body.initialPassword) throw coded(400, 'INITIAL_PASSWORD_REQUIRED', 'Set an initial password of at least 8 characters.');
      const clash = await this.prisma.adminUser.findFirst({ where: { OR: [{ id }, { loginKey: loginKeyFor(name) }] } });
      if (clash) throw exists();
      authIdentityId = await this.createKeycloakAdmin(name, body.initialPassword, exists);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const clash = await tx.adminUser.findFirst({ where: { OR: [{ id }, { loginKey: loginKeyFor(name) }] } });
        if (clash) throw exists();
        await tx.adminUser.create({ data: { id, name, loginKey: loginKeyFor(name), roleCode: body.roleCode, createdById: admin.id, authIdentityId } });
        await this.audit.write(adminAudit(admin, { action: 'ADMIN_USER_CREATED', metadata: { targetAdminId: id, roleCode: body.roleCode } }), tx);
      });
    } catch (e) {
      if (authIdentityId) await this.kc.deleteUser(authIdentityId).catch(() => undefined);
      // A concurrent create of the same name loses on the unique key.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw exists();
      throw e;
    }
    return this.view(id);
  }

  /** Keycloak user for a new admin: slug username, the realm admin role (TD §7). Never logs the password. */
  private async createKeycloakAdmin(name: string, password: string, exists: () => Error): Promise<string> {
    const username = keycloakUsernameFor(name);
    let sub: string;
    try {
      sub = await this.kc.createUser({
        username,
        email: `${username}@admins.nexus.local`,
        firstName: name.split(' ')[0],
        lastName: name.split(' ').slice(1).join(' ') || name.split(' ')[0], // Keycloak's user profile requires both names
        enabled: true,
        emailVerified: true,
        credentials: [{ type: 'password', value: password, temporary: false }],
      });
    } catch (e) {
      if (e instanceof KeycloakError && e.status === 409) throw exists();
      if (e instanceof KeycloakError && e.status === 400) throw new BadRequestException(e.description ?? 'This password does not meet the password policy.');
      throw identityUnavailable();
    }
    try {
      await this.kc.addRealmRole(sub, keycloakSettings().adminRole);
    } catch {
      await this.kc.deleteUser(sub).catch(() => undefined);
      throw identityUnavailable();
    }
    return sub;
  }

  /**
   * Keycloak mode: enable/disable the admin's Keycloak user (TD §7). Called
   * inside the transaction after the rule checks and before the database
   * write, so a Keycloak failure (503) rolls everything back.
   */
  private async syncKeycloakEnabled(authIdentityId: string | null, enabled: boolean) {
    if (!isKeycloakMode() || !authIdentityId) return;
    try {
      await this.kc.setEnabled(authIdentityId, enabled);
    } catch {
      throw identityUnavailable();
    }
  }

  /** Locks every admin row, so two concurrent changes can't both pass the LAST_IAM_ADMIN check. */
  private async lockAll(tx: Tx) {
    await tx.$queryRaw`SELECT id FROM admin_users ORDER BY id FOR UPDATE`;
    return tx.adminUser.findMany({ select: { id: true, roleCode: true, status: true } });
  }

  private async target(tx: Tx, id: string) {
    const t = await tx.adminUser.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Admin user not found.');
    return t;
  }

  async changeRole(admin: AdminContext, id: string, roleCode: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const all = await this.lockAll(tx);
      const t = await this.target(tx, id);
      if (t.id === admin.id) throw selfChange();
      if (!ADMIN_ROLES.some((r) => r.code === roleCode)) throw new BankingRuleError('UNKNOWN_ROLE', 'Choose one of the existing roles.');
      if (t.roleCode === roleCode) throw new BankingRuleError('INVALID_STATE', 'This admin already has that role.');
      if (leavesNoIamAdmin(all, id, { roleCode })) throw lastIam();
      await tx.adminUser.update({ where: { id }, data: { roleCode } });
      await this.audit.write(adminAudit(admin, { action: 'ADMIN_USER_ROLE_CHANGED', reason, metadata: { targetAdminId: id, from: t.roleCode, to: roleCode } }), tx);
    });
    return this.view(id);
  }

  async suspend(admin: AdminContext, id: string, reason: string, now: Date) {
    await this.prisma.$transaction(async (tx) => {
      const all = await this.lockAll(tx);
      const t = await this.target(tx, id);
      if (t.id === admin.id) throw selfChange();
      if (t.status === 'SUSPENDED') throw new BankingRuleError('INVALID_STATE', 'This admin is already suspended.');
      if (leavesNoIamAdmin(all, id, { status: 'SUSPENDED' })) throw lastIam();
      await this.syncKeycloakEnabled(t.authIdentityId, false);
      await tx.adminUser.update({ where: { id }, data: { status: 'SUSPENDED', statusReason: reason, statusChangedAt: now } });
      await this.audit.write(adminAudit(admin, { action: 'ADMIN_USER_SUSPENDED', reason, metadata: { targetAdminId: id } }), tx);
    });
    return this.view(id);
  }

  async reactivate(admin: AdminContext, id: string, reason: string, now: Date) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockAll(tx);
      const t = await this.target(tx, id);
      if (t.status === 'ACTIVE') throw new BankingRuleError('INVALID_STATE', 'This admin is already active.');
      await this.syncKeycloakEnabled(t.authIdentityId, true);
      await tx.adminUser.update({ where: { id }, data: { status: 'ACTIVE', statusReason: reason, statusChangedAt: now } });
      await this.audit.write(adminAudit(admin, { action: 'ADMIN_USER_REACTIVATED', reason, metadata: { targetAdminId: id } }), tx);
    });
    return this.view(id);
  }
}
