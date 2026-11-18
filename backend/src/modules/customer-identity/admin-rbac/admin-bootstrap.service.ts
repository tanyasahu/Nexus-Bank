import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { ADMIN_ROLES, ADMIN_USERS, loginKeyFor } from './rbac.constants';

/**
 * Idempotent seed of admin roles and users (ADR-0026 §2). createMany +
 * skipDuplicates is race-safe when two instances boot together. Role names
 * and permissions are reset to the code constant on every boot; existing
 * users are left as they are (so a SUSPENDED status sticks).
 */
@Injectable()
export class AdminBootstrapService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.prisma.adminRole.createMany({
      data: ADMIN_ROLES.map((r) => ({ code: r.code, name: r.name, permissions: r.permissions })),
      skipDuplicates: true,
    });
    for (const r of ADMIN_ROLES) {
      await this.prisma.adminRole.update({ where: { code: r.code }, data: { name: r.name, permissions: r.permissions } });
    }
    await this.prisma.adminUser.createMany({
      data: ADMIN_USERS.map((u) => ({ id: u.id, name: u.name, loginKey: loginKeyFor(u.name), roleCode: u.roleCode })),
      skipDuplicates: true,
    });
  }
}
