import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, KycStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ActivationService } from '../activation/activation.service';

/**
 * Admin-facing KYC review (ADR-0007: simulated auto-checks feed a manual
 * admin decision; auto-checks never gate status themselves). Every
 * approve/reject/request-info action here writes an AuditLogEntry
 * (ADR-0005) and, for approve/reject, triggers ActivationService.recompute
 * (technical-design.md §3, §5.3).
 */
@Injectable()
export class KycAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly activation: ActivationService,
  ) {}

  /** Admin queue: all submissions pending some admin action. */
  async getQueue(filter?: string) {
    const statuses =
      filter === 'additional-info'
        ? [KycStatus.ADDITIONAL_INFO_REQUESTED]
        : [KycStatus.PENDING_REVIEW, KycStatus.ADDITIONAL_INFO_REQUESTED];

    return this.prisma.kycSubmission.findMany({
      where: { status: { in: statuses } },
      orderBy: { createdAt: 'asc' },
      include: { customer: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
  }

  private async getSubmissionOrThrow(submissionId: string) {
    const submission = await this.prisma.kycSubmission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new NotFoundException('KYC submission not found.');
    return submission;
  }

  async getSubmission(submissionId: string) {
    return this.getSubmissionOrThrow(submissionId);
  }

  private assertReviewable(status: KycStatus) {
    if (status !== KycStatus.PENDING_REVIEW && status !== KycStatus.ADDITIONAL_INFO_REQUESTED) {
      throw new BadRequestException(`Submission is not in a reviewable state (current: ${status}).`);
    }
  }

  async approve(submissionId: string, adminId: string, note?: string) {
    const submission = await this.getSubmissionOrThrow(submissionId);
    this.assertReviewable(submission.status);

    const updated = await this.prisma.kycSubmission.update({
      where: { id: submissionId },
      data: {
        status: KycStatus.APPROVED,
        reviewerNote: note ?? null,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    });

    await this.prisma.customer.update({
      where: { id: submission.customerId },
      data: { kycStatus: KycStatus.APPROVED },
    });

    await this.audit.write({
      customerId: submission.customerId,
      actorType: ActorType.ADMIN,
      actorId: adminId,
      action: 'KYC_APPROVED',
      reason: note,
      metadata: { submissionId },
    });

    await this.activation.recompute(submission.customerId);

    return updated;
  }

  async reject(submissionId: string, adminId: string, reason: string) {
    const submission = await this.getSubmissionOrThrow(submissionId);
    this.assertReviewable(submission.status);

    const updated = await this.prisma.kycSubmission.update({
      where: { id: submissionId },
      data: {
        status: KycStatus.REJECTED,
        reviewerNote: reason,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    });

    await this.prisma.customer.update({
      where: { id: submission.customerId },
      data: { kycStatus: KycStatus.REJECTED },
    });

    await this.audit.write({
      customerId: submission.customerId,
      actorType: ActorType.ADMIN,
      actorId: adminId,
      action: 'KYC_REJECTED',
      reason,
      metadata: { submissionId },
    });

    await this.activation.recompute(submission.customerId);

    return updated;
  }

  async requestInfo(submissionId: string, adminId: string, note: string) {
    const submission = await this.getSubmissionOrThrow(submissionId);
    this.assertReviewable(submission.status);

    const updated = await this.prisma.kycSubmission.update({
      where: { id: submissionId },
      data: {
        status: KycStatus.ADDITIONAL_INFO_REQUESTED,
        reviewerNote: note,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    });

    await this.prisma.customer.update({
      where: { id: submission.customerId },
      data: { kycStatus: KycStatus.ADDITIONAL_INFO_REQUESTED },
    });

    await this.audit.write({
      customerId: submission.customerId,
      actorType: ActorType.ADMIN,
      actorId: adminId,
      action: 'KYC_ADDITIONAL_INFO_REQUESTED',
      reason: note,
      metadata: { submissionId },
    });

    // No activation recompute here — ADDITIONAL_INFO_REQUESTED is not
    // APPROVED, so activation remains unaffected (technical-design.md §3
    // only lists approve/reject as activation-recompute triggers), but we
    // still leave kycStatus != APPROVED, which keeps `activated` false
    // regardless.

    return updated;
  }
}
