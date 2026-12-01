import { Injectable } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

/** Read filters for the admin audit log (TD §5.11). Read-only: nothing here changes rows. */
export interface AuditQuery {
  createdAt?: { gte?: Date; lt?: Date };
  actorTypes?: ActorType[];
  actorId?: string;
  actions?: string[];
  customerId?: string;
  q?: string;
  skip?: number;
  take?: number;
}

export interface WriteAuditEntryInput {
  customerId?: string | null;
  actorType: ActorType;
  actorId?: string | null;
  action: string;
  reason?: string | null;
  metadata?: Prisma.InputJsonValue | null;
}

/**
 * Shared AuditLogEntry writer (ADR-0005).
 *
 * This is the ONLY service in the codebase that writes AuditLogEntry rows.
 * There are intentionally no update or delete methods here, and none
 * should ever be added — the audit log is append-only at the application
 * layer, with no corresponding API endpoints to mutate past entries.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** ADR-0037: pass `tx` to write inside the caller's transaction so change and audit row commit together. */
  async write(input: WriteAuditEntryInput, tx?: Prisma.TransactionClient) {
    return (tx ?? this.prisma).auditLogEntry.create({
      data: {
        customerId: input.customerId ?? null,
        actorType: input.actorType,
        actorId: input.actorId ?? null,
        action: input.action,
        reason: input.reason ?? null,
        metadata: input.metadata ?? Prisma.JsonNull,
      },
    });
  }

  private whereFor(f: AuditQuery): Prisma.AuditLogEntryWhereInput {
    return {
      ...(f.createdAt ? { createdAt: f.createdAt } : {}),
      ...(f.actorTypes?.length ? { actorType: { in: f.actorTypes } } : {}),
      ...(f.actorId ? { actorId: f.actorId } : {}),
      ...(f.actions?.length ? { action: { in: f.actions } } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.q ? { OR: [{ action: { contains: f.q, mode: 'insensitive' as const } }, { reason: { contains: f.q, mode: 'insensitive' as const } }] } : {}),
    };
  }

  /** Read-only: filtered page, newest first (createdAt desc, id desc); `total` only when asked. */
  async query(f: AuditQuery, withTotal = true) {
    const where = this.whereFor(f);
    const [rows, total] = await Promise.all([
      this.prisma.auditLogEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: f.skip, take: f.take }),
      withTotal ? this.prisma.auditLogEntry.count({ where }) : Promise.resolve(0),
    ]);
    return { rows, total };
  }

  /** Read-only: every distinct action code present in the table. */
  async distinctActions(): Promise<string[]> {
    const rows = await this.prisma.auditLogEntry.groupBy({ by: ['action'] });
    return rows.map((r) => r.action);
  }

  /** Read-only: list audit entries for a given customer, newest first. */
  async listForCustomer(customerId: string) {
    return this.prisma.auditLogEntry.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
