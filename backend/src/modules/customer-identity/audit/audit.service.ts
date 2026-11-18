import { Injectable } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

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

  /** Read-only: list audit entries for a given customer, newest first. */
  async listForCustomer(customerId: string) {
    return this.prisma.auditLogEntry.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
