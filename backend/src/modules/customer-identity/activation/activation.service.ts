import { Injectable } from '@nestjs/common';
import { ActorType, Customer, KycStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/**
 * The ONLY service in the codebase allowed to write Customer.activated.
 *
 * Per technical-design.md §3 and ADR-0002/ADR-0003: activation is a stored,
 * denormalized boolean recomputed from emailVerified, mobileVerified, and
 * kycStatus every time any of those three changes. No other module may set
 * `activated` directly — verification, kyc-admin, etc. must call
 * `recompute()` after persisting their own status change instead.
 */
@Injectable()
export class ActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Pure function form, used directly by unit tests — no I/O. */
  static computeActivated(customer: Pick<Customer, 'emailVerified' | 'mobileVerified' | 'kycStatus'>): boolean {
    return (
      customer.emailVerified === true &&
      customer.mobileVerified === true &&
      customer.kycStatus === KycStatus.APPROVED
    );
  }

  /**
   * Recomputes and persists `activated` for the given customer, writing an
   * audit entry only if the value actually changed (technical-design.md §3).
   * Must be called after every write to emailVerified, mobileVerified, or
   * kycStatus.
   */
  async recompute(customerId: string): Promise<Customer> {
    const customer = await this.prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
    });

    const wasActivated = customer.activated;
    const nowActivated = ActivationService.computeActivated(customer);

    const updated = await this.prisma.customer.update({
      where: { id: customerId },
      data: { activated: nowActivated },
    });

    if (nowActivated !== wasActivated) {
      await this.audit.write({
        customerId,
        actorType: ActorType.SYSTEM,
        action: 'ACTIVATION_CHANGED',
        metadata: { to: nowActivated },
      });
    }

    return updated;
  }
}
