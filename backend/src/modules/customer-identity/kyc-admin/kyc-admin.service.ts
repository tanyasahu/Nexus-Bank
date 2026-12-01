import { Injectable, NotFoundException } from '@nestjs/common';
import { KycStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { istStartOfDay } from '../../banking/common/money';
import { BankingRuleError } from '../../banking/common/rule-error';
import { parseCsvEnum, parsePaging, parseString } from '../../admin-console/common/admin-query';
import { AdminContext, adminAudit } from '../admin-rbac/admin-identity';
import { ActivationService } from '../activation/activation.service';
import { AuditService } from '../audit/audit.service';
import { buildChecks, queueReason, readAutoChecks, submittedAtOf, summariseChecks } from './kyc-checks.mapper';

const QUEUE_STATUSES = ['PENDING_REVIEW', 'ADDITIONAL_INFO_REQUESTED', 'APPROVED', 'REJECTED'] as const;
const OPEN: KycStatus[] = [KycStatus.PENDING_REVIEW, KycStatus.ADDITIONAL_INFO_REQUESTED];

const words = (q: string) => q.split(/\s+/).filter(Boolean);
const contains = (v: string) => ({ contains: v, mode: 'insensitive' as const });

/**
 * Admin-facing KYC review (ADR-0007: simulated auto-checks feed a manual
 * admin decision; auto-checks never gate status themselves). Shapes follow
 * Module 06 TD §5.8. Every decision writes its AuditLogEntry in the same
 * transaction as the status change (ADR-0005, ADR-0037) and, for approve and
 * reject, calls ActivationService.recompute afterwards (Module 01 TD §3).
 * The actor is the resolved AdminUser: reviewedBy and the audit actorId are
 * AdminUser.id, and the audit metadata carries { adminId, role } (ADR-0026 §7).
 */
@Injectable()
export class KycAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly activation: ActivationService,
  ) {}

  private async adminRef(id: string | null) {
    if (!id) return null;
    const a = await this.prisma.adminUser.findUnique({ where: { id }, select: { id: true, name: true } });
    return a ? { id: a.id, name: a.name } : { id, name: id };
  }

  // ------------------------------------------------------------------ queue

  async getQueue(q: { status?: unknown; q?: unknown; page?: unknown; pageSize?: unknown }) {
    const { page, pageSize, skip } = parsePaging(q, 20);
    const statuses = parseCsvEnum(q.status, QUEUE_STATUSES, 'status') ?? OPEN;
    const text = parseString(q.q, 'q');
    const onlyDecided = statuses.every((s) => s === 'APPROVED' || s === 'REJECTED');
    const where: Prisma.KycSubmissionWhereInput = {
      status: { in: statuses as KycStatus[] },
      ...(text
        ? {
            customer: {
              AND: words(text).map((w) => ({ OR: [{ firstName: contains(w) }, { lastName: contains(w) }, { email: contains(w) }, { customerNumber: contains(w) }] })),
            },
          }
        : {}),
    };
    // KYC timestamps are written in real time (not the sandbox clock), so "now" and "today" are too.
    const now = new Date();
    const todayStart = istStartOfDay(now);
    const [rows, total, pendingReview, additionalInfo, approvedToday, rejectedToday] = await Promise.all([
      this.prisma.kycSubmission.findMany({
        where,
        orderBy: onlyDecided ? [{ reviewedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }] : [{ updatedAt: 'asc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: { customer: { select: { id: true, firstName: true, lastName: true, customerNumber: true, email: true } } },
      }),
      this.prisma.kycSubmission.count({ where }),
      this.prisma.kycSubmission.count({ where: { status: 'PENDING_REVIEW' } }),
      this.prisma.kycSubmission.count({ where: { status: 'ADDITIONAL_INFO_REQUESTED' } }),
      this.prisma.kycSubmission.count({ where: { status: 'APPROVED', reviewedAt: { gte: todayStart } } }),
      this.prisma.kycSubmission.count({ where: { status: 'REJECTED', reviewedAt: { gte: todayStart } } }),
    ]);
    const admins = new Map<string, { id: string; name: string }>();
    for (const id of new Set(rows.map((r) => r.reviewedBy).filter((x): x is string => !!x))) admins.set(id, (await this.adminRef(id))!);
    const items = rows.map((s) => {
      const ac = readAutoChecks(s.autoChecks);
      const submittedAt = submittedAtOf(s);
      return {
        submissionId: s.id,
        customer: { id: s.customer.id, name: `${s.customer.firstName} ${s.customer.lastName}`.trim(), customerNumber: s.customer.customerNumber, email: s.customer.email },
        status: s.status,
        submittedAt,
        ageHours: Math.max(0, Math.floor((now.getTime() - submittedAt.getTime()) / 3_600_000)),
        autoChecks: summariseChecks(ac),
        reasonInQueue: queueReason(s.status, s.reviewerNote, ac),
        reviewedBy: s.reviewedBy ? (admins.get(s.reviewedBy) ?? null) : null,
      };
    });
    return { items, total, page, pageSize, counts: { pendingReview, additionalInfo, approvedToday, rejectedToday } };
  }

  // ------------------------------------------------------------------ detail

  /** KycDetail (TD §5.8). A draft (IN_PROGRESS) is not visible to the review console. */
  async getSubmission(submissionId: string) {
    const s = await this.prisma.kycSubmission.findUnique({
      where: { id: submissionId },
      include: { customer: { select: { id: true, firstName: true, lastName: true, customerNumber: true, email: true, mobile: true, kycStatus: true, activated: true } } },
    });
    if (!s || s.status === 'IN_PROGRESS') throw new NotFoundException('KYC submission not found.');
    const [previous, reviewedBy] = await Promise.all([
      this.prisma.kycSubmission.findMany({
        where: { customerId: s.customerId, id: { not: s.id }, status: { not: 'IN_PROGRESS' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.adminRef(s.reviewedBy),
    ]);
    const ac = readAutoChecks(s.autoChecks);
    return {
      submissionId: s.id,
      status: s.status,
      submittedAt: submittedAtOf(s),
      customer: {
        id: s.customer.id,
        name: `${s.customer.firstName} ${s.customer.lastName}`.trim(),
        customerNumber: s.customer.customerNumber,
        email: s.customer.email,
        mobile: s.customer.mobile,
        kycStatus: s.customer.kycStatus,
        activated: s.customer.activated,
      },
      personalInfo: s.personalInfo,
      address: s.address,
      documents: s.documents,
      nominee: s.nominee ?? null,
      checks: buildChecks(ac),
      autoChecks: ac ? { passed: ac.passed, total: ac.total, faceMatchPercent: ac.faceMatchPercent, riskFlags: ac.riskFlags } : null,
      reviewerNote: s.reviewerNote,
      reviewedBy,
      reviewedAt: s.reviewedAt,
      previousSubmissions: previous.map((p) => ({ id: p.id, status: p.status, submittedAt: submittedAtOf(p), reviewedAt: p.reviewedAt, reviewerNote: p.reviewerNote })),
    };
  }

  // ------------------------------------------------------------------ decisions

  /**
   * Locks the row, re-checks it is reviewable (422 INVALID_STATE, TD §5.8),
   * applies the decision, and audits it, all in one transaction.
   */
  private async decide(
    submissionId: string,
    admin: AdminContext,
    outcome: { status: KycStatus; note: string | null; action: string },
  ) {
    const customerId = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM kyc_submissions WHERE id = ${submissionId} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('KYC submission not found.');
      const s = await tx.kycSubmission.findUniqueOrThrow({ where: { id: submissionId } });
      if (s.status === 'IN_PROGRESS') throw new NotFoundException('KYC submission not found.');
      if (s.status !== KycStatus.PENDING_REVIEW && s.status !== KycStatus.ADDITIONAL_INFO_REQUESTED) {
        throw new BankingRuleError('INVALID_STATE', `This submission is not waiting for review (it is ${s.status}).`);
      }
      await tx.kycSubmission.update({
        where: { id: submissionId },
        data: { status: outcome.status, reviewerNote: outcome.note, reviewedBy: admin.id, reviewedAt: new Date() },
      });
      await tx.customer.update({ where: { id: s.customerId }, data: { kycStatus: outcome.status } });
      await this.audit.write(
        adminAudit(admin, { customerId: s.customerId, action: outcome.action, reason: outcome.note, metadata: { submissionId } }),
        tx,
      );
      return s.customerId;
    });
    // ActivationService is the only writer of Customer.activated. ADDITIONAL_INFO_REQUESTED is not
    // APPROVED, so a request leaves activation unaffected and needs no recompute.
    if (outcome.status === KycStatus.APPROVED || outcome.status === KycStatus.REJECTED) await this.activation.recompute(customerId);
    return this.getSubmission(submissionId);
  }

  approve(submissionId: string, admin: AdminContext, note?: string) {
    return this.decide(submissionId, admin, { status: KycStatus.APPROVED, note: note ?? null, action: 'KYC_APPROVED' });
  }

  reject(submissionId: string, admin: AdminContext, reason: string) {
    return this.decide(submissionId, admin, { status: KycStatus.REJECTED, note: reason, action: 'KYC_REJECTED' });
  }

  requestInfo(submissionId: string, admin: AdminContext, note: string) {
    return this.decide(submissionId, admin, { status: KycStatus.ADDITIONAL_INFO_REQUESTED, note, action: 'KYC_ADDITIONAL_INFO_REQUESTED' });
  }
}
