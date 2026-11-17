import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, KycStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SaveKycDraftDto } from './dto/save-kyc-draft.dto';
import { AutoChecksService } from './auto-checks.service';

/**
 * Customer-facing KYC: draft save/resume, submit, and the customer's own
 * multi-status view (business-requirements.md §3.12, technical-design.md
 * §5.3, §6).
 *
 * KYC state machine (technical-design.md §5.3):
 *   NOT_STARTED -> IN_PROGRESS -> PENDING_REVIEW
 *   REJECTED -> IN_PROGRESS (unlimited resubmission, ADR-0006 §3)
 * Admin-driven transitions (PENDING_REVIEW -> APPROVED/REJECTED/
 * ADDITIONAL_INFO_REQUESTED) live in kyc-admin, not here.
 */
@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly autoChecks: AutoChecksService,
  ) {}

  private async getCustomerOrThrow(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException('Customer not found.');
    return customer;
  }

  /** The customer's active (non-terminal-approved) draft, or null. */
  private async getActiveDraft(customerId: string) {
    return this.prisma.kycSubmission.findFirst({
      where: {
        customerId,
        status: { in: [KycStatus.IN_PROGRESS, KycStatus.ADDITIONAL_INFO_REQUESTED] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Saved answers of the resumable draft, so the KYC form can prefill and resume (ADR-0006). */
  async getDraft(customerId: string) {
    const draft = await this.getActiveDraft(customerId);
    if (!draft) return { draft: null };
    return {
      draft: {
        step: draft.step,
        personalInfo: draft.personalInfo,
        address: draft.address,
        documents: draft.documents,
        nominee: draft.nominee,
      },
    };
  }

  async saveDraft(customerId: string, dto: SaveKycDraftDto) {
    await this.getCustomerOrThrow(customerId);

    let draft = await this.getActiveDraft(customerId);

    if (!draft) {
      // Either first attempt, or resubmission after rejection — in both
      // cases a fresh IN_PROGRESS submission is created (ADR-0006 §3:
      // unlimited resubmission, no cap).
      draft = await this.prisma.kycSubmission.create({
        data: {
          customerId,
          step: dto.step,
          personalInfo: (dto.personalInfo ?? {}) as Prisma.InputJsonValue,
          address: (dto.address ?? {}) as Prisma.InputJsonValue,
          documents: (dto.documents ?? {}) as Prisma.InputJsonValue,
          nominee: (dto.nominee ?? undefined) as Prisma.InputJsonValue | undefined,
          status: KycStatus.IN_PROGRESS,
        },
      });
    } else {
      draft = await this.prisma.kycSubmission.update({
        where: { id: draft.id },
        data: {
          step: dto.step,
          personalInfo: (dto.personalInfo ?? (draft.personalInfo as object)) as Prisma.InputJsonValue,
          address: (dto.address ?? (draft.address as object)) as Prisma.InputJsonValue,
          documents: (dto.documents ?? (draft.documents as object)) as Prisma.InputJsonValue,
          nominee: (dto.nominee ?? (draft.nominee as object | undefined)) as
            | Prisma.InputJsonValue
            | undefined,
        },
      });
    }

    await this.prisma.customer.update({
      where: { id: customerId },
      data: { kycStatus: KycStatus.IN_PROGRESS, registrationStep: null },
    });

    return draft;
  }

  async submit(customerId: string) {
    const customer = await this.getCustomerOrThrow(customerId);
    const draft = await this.getActiveDraft(customerId);

    if (!draft) {
      throw new BadRequestException('No in-progress KYC draft to submit. Save a draft first.');
    }

    const autoCheckResult = this.autoChecks.run(
      draft.id,
      draft.personalInfo as never,
      draft.address as never,
      draft.documents as never,
    );

    const updated = await this.prisma.kycSubmission.update({
      where: { id: draft.id },
      data: {
        status: KycStatus.PENDING_REVIEW,
        autoChecks: autoCheckResult as unknown as Prisma.InputJsonValue,
      },
    });

    await this.prisma.customer.update({
      where: { id: customerId },
      data: { kycStatus: KycStatus.PENDING_REVIEW },
    });

    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'KYC_SUBMITTED',
      metadata: { submissionId: draft.id },
    });

    return updated;
  }

  /** Customer's own multi-status view — independent dimensions, not one combined status (Decision 3, §3.12). */
  async getStatus(customerId: string) {
    const customer = await this.getCustomerOrThrow(customerId);
    const latestSubmission = await this.prisma.kycSubmission.findFirst({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });

    return {
      emailVerified: customer.emailVerified,
      mobileVerified: customer.mobileVerified,
      kycStatus: customer.kycStatus,
      activated: customer.activated,
      latestKycSubmission: latestSubmission
        ? {
            id: latestSubmission.id,
            status: latestSubmission.status,
            step: latestSubmission.step,
            autoChecks: latestSubmission.autoChecks,
            reviewerNote: latestSubmission.reviewerNote,
            reviewedAt: latestSubmission.reviewedAt,
          }
        : null,
    };
  }
}
