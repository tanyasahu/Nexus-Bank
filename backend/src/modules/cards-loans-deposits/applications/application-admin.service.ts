import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, Application, ApplicationStatus, ApplicationType, Prisma, Recommendation } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { istDate, istStartOfDay, maskAccount, toNum } from '../../banking/common/money';
import { Registry } from '../../banking/common/registries';
import { BankingRuleError } from '../../banking/common/rule-error';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { AdminContext, adminAudit, permissionDenied } from '../../customer-identity/admin-rbac/admin-identity';
import { parseCsvEnum, parsePaging, parseString } from '../../admin-console/common/admin-query';
import { eligibilityChecks } from './eligibility-checks';
import { customerIdsMatching } from '../../admin-console/common/refs';
import { lockCustomer } from '../product-actions/product-actions.service';
import { APPLICATION_APPROVERS, ApplicationApprover } from './application-approvers';
import { productName, toSummary } from './application-view';

/** TD §5.6: type → permission. */
export const TYPE_PERMISSION: Record<ApplicationType, string> = { LOAN: 'loans.approve', CREDIT_CARD: 'cards.approve' };

export const permittedTypes = (admin: AdminContext): ApplicationType[] =>
  (Object.keys(TYPE_PERMISSION) as ApplicationType[]).filter((t) => admin.permissions.includes(TYPE_PERMISSION[t]));

export interface ListQuery {
  type?: string;
  status?: string;
  recommendation?: string;
  q?: string;
  customerId?: string;
  productCode?: string;
  page?: number | string;
  pageSize?: number | string;
}

const STATUSES: ApplicationStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'DECLINED', 'DISBURSED'];
const RECS: Recommendation[] = ['APPROVE', 'REFER', 'DECLINE'];

const validNote = (note: unknown): string => {
  const n = typeof note === 'string' ? note.trim() : '';
  if (n.length < 3 || n.length > 500) throw new BankingRuleError('NOTE_REQUIRED', 'Add a note of 3–500 characters.');
  return n;
};

/**
 * Admin application review (ADR-0021 §3, ADR-0026 §9; TD §5.6). Reads and
 * decisions are scoped to the types the admin's role may decide; a
 * not-permitted id is 404, the same as unknown.
 */
@Injectable()
export class ApplicationAdminService {
  private readonly logger = new Logger(ApplicationAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly customerStatus: CustomerStatusService,
    @Inject(APPLICATION_APPROVERS) private readonly approvers: Registry<ApplicationApprover>,
  ) {}

  private async view(a: Application) {
    const [customer, admin, account] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: a.customerId } }),
      a.decidedByAdminId ? this.prisma.adminUser.findUnique({ where: { id: a.decidedByAdminId } }) : null,
      a.disbursalAccountId ? this.prisma.account.findUnique({ where: { id: a.disbursalAccountId } }) : null,
    ]);
    return {
      ...toSummary(a),
      customer: {
        id: a.customerId,
        name: customer ? `${customer.firstName} ${customer.lastName}`.trim() : '',
        customerNumber: customer?.customerNumber ?? null,
      },
      employmentType: a.employmentType,
      monthlyIncomePaise: toNum(a.monthlyIncomePaise),
      sandboxScore: a.sandboxScore,
      ageYears: a.ageYears,
      existingEmiPaise: toNum(a.existingEmiPaise),
      foirBps: a.foirBps,
      recommendation: a.recommendation,
      recommendationReasons: (a.recommendationReasons as string[]) ?? [],
      eligibilityChecks: eligibilityChecks({
        ageYears: a.ageYears,
        sandboxScore: a.sandboxScore,
        foirBps: a.foirBps,
        monthlyIncomePaise: toNum(a.monthlyIncomePaise),
        recommendationReasons: (a.recommendationReasons as string[]) ?? [],
      }),
      recommendedLimitPaise: toNum(a.recommendedLimitPaise),
      decidedBy: a.decidedByAdminId ? { id: a.decidedByAdminId, name: admin?.name ?? a.decidedByAdminId, role: a.decidedByRole } : null,
      decisionNote: a.decisionNote,
      overridden: a.overridden,
      disbursalAccountMasked: account ? maskAccount(account.accountNumber) : null,
    };
  }

  async list(admin: AdminContext, q: ListQuery) {
    const allowed = permittedTypes(admin);
    let types = allowed;
    if (q.type) {
      if (!(Object.keys(TYPE_PERMISSION) as string[]).includes(q.type)) throw new BadRequestException('Unknown application type.');
      if (!allowed.includes(q.type as ApplicationType)) throw permissionDenied();
      types = [q.type as ApplicationType];
    }
    const statuses = (q.status ? q.status.split(',') : ['SUBMITTED', 'UNDER_REVIEW']).filter((s): s is ApplicationStatus =>
      STATUSES.includes(s as ApplicationStatus),
    );
    // TD §5.9: q is the reference or the customer's name/number; customerId narrows to one customer.
    const text = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');
    if (customerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) throw new BadRequestException('customerId must be a customer id.');
    const productCodes = parseCsvEnum(q.productCode, ['PL', 'HL', 'VL', 'ED', 'CC_SIGNATURE'] as const, 'productCode');
    const matching = text ? await customerIdsMatching(this.prisma, text) : [];
    const where: Prisma.ApplicationWhereInput = {
      type: { in: types },
      ...(customerId ? { customerId } : {}),
      ...(productCodes ? { productCode: { in: productCodes } } : {}),
      ...(text ? { OR: [{ reference: { contains: text, mode: 'insensitive' } }, { customerId: { in: matching } }] } : {}),
      status: { in: statuses },
      ...(q.recommendation && RECS.includes(q.recommendation as Recommendation) ? { recommendation: q.recommendation as Recommendation } : {}),
    };
    const { page, pageSize } = parsePaging(q, 20);
    const todayStart = istStartOfDay(this.clock.now());
    const scoped = { type: { in: allowed } };
    const [rows, total, submitted, underReview, approvedToday, declinedToday] = await Promise.all([
      this.prisma.application.findMany({ where, orderBy: { submittedAt: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.application.count({ where }),
      this.prisma.application.count({ where: { ...scoped, status: 'SUBMITTED' } }),
      this.prisma.application.count({ where: { ...scoped, status: 'UNDER_REVIEW' } }),
      this.prisma.application.count({ where: { ...scoped, status: { in: ['APPROVED', 'DISBURSED'] }, decidedAt: { gte: todayStart } } }),
      this.prisma.application.count({ where: { ...scoped, status: 'DECLINED', decidedAt: { gte: todayStart } } }),
    ]);
    return { items: await Promise.all(rows.map((r) => this.view(r))), total, page, pageSize, counts: { submitted, underReview, approvedToday, declinedToday } };
  }

  private async scopedFind(admin: AdminContext, id: string) {
    const a = await this.prisma.application.findUnique({ where: { id } });
    if (!a || !permittedTypes(admin).includes(a.type)) throw new NotFoundException('Application not found.');
    return a;
  }

  async get(admin: AdminContext, id: string) {
    return this.view(await this.scopedFind(admin, id));
  }

  /** Locks the row and re-checks it is undecided (TD §5.6 "Locking"). */
  private async lockOpen(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM applications WHERE id = ${id} FOR UPDATE`;
    const a = await tx.application.findUniqueOrThrow({ where: { id } });
    if (a.status !== 'SUBMITTED' && a.status !== 'UNDER_REVIEW') {
      throw new BankingRuleError('INVALID_STATE', 'This application has already been decided.');
    }
    return a;
  }

  private label(a: Application) {
    return a.type === 'LOAN' ? 'Loan application' : 'Card application';
  }

  async startReview(admin: AdminContext, id: string) {
    await this.scopedFind(admin, id);
    const now = this.clock.now();
    const a = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockOpen(tx, id);
      if (cur.status !== 'SUBMITTED') throw new BankingRuleError('INVALID_STATE', 'Review has already started.');
      const updated = await tx.application.update({ where: { id }, data: { status: 'UNDER_REVIEW', reviewStartedAt: now } });
      // ADR-0037: audit rows commit with the transition.
      await this.audit.write(adminAudit(admin, { customerId: updated.customerId, action: 'APPLICATION_REVIEW_STARTED', metadata: { applicationId: id, reference: updated.reference } }), tx);
      await this.statusAudit(updated, 'SUBMITTED', 'UNDER_REVIEW', tx);
      return updated;
    });
    await this.notifications.notify(a.customerId, 'APPLICATION_UNDER_REVIEW', `${this.label(a)} ${a.reference} is under review`, `We’re reviewing your ${productName(a.productCode)} application.`);
    return this.view(a);
  }

  async approve(admin: AdminContext, id: string, body: { note?: unknown; creditLimitPaise?: number }) {
    const found = await this.scopedFind(admin, id);
    const note = validNote(body.note);
    const approver = this.approvers.list().find((x) => x.type === found.type);
    if (!approver) throw new Error(`No ApplicationApprover registered for ${found.type}`);
    const now = this.clock.now();
    let from: ApplicationStatus = 'SUBMITTED';
    const { app, outcome } = await this.prisma.$transaction(
      async (tx) => {
        if (approver.customerLock) await lockCustomer(tx, found.customerId);
        const cur = await this.lockOpen(tx, id);
        from = cur.status;
        // TD §5.9: no disbursal or card issue while the customer is restricted; checked under the locks, before posting.
        await this.customerStatus.assertActive(found.customerId, tx);
        const outcome = await approver.approve(tx, cur, { creditLimitPaise: body.creditLimitPaise, now });
        const app = await tx.application.update({
          where: { id },
          data: {
            ...outcome.data,
            status: outcome.status,
            reviewStartedAt: cur.reviewStartedAt ?? now,
            decidedAt: now,
            decidedByAdminId: admin.id,
            decidedByRole: admin.roleCode,
            decisionNote: note,
            overridden: cur.recommendation !== 'APPROVE',
          },
        });
        // ADR-0037: the decision's audit rows commit with the decision.
        await this.audit.write(
          adminAudit(admin, {
            customerId: app.customerId,
            action: 'APPLICATION_APPROVED',
            metadata: { applicationId: id, reference: app.reference, note, recommendation: app.recommendation, overridden: app.overridden, ...(outcome.auditMetadata ?? {}) },
          }),
          tx,
        );
        if (from === 'SUBMITTED') await this.statusAudit(app, 'SUBMITTED', 'UNDER_REVIEW', tx);
        await this.statusAudit(app, 'UNDER_REVIEW', 'APPROVED', tx);
        if (outcome.status === 'DISBURSED') await this.statusAudit(app, 'APPROVED', 'DISBURSED', tx);
        return { app, outcome };
      },
      { timeout: 30_000 },
    );
    await this.notifications.notify(app.customerId, 'APPLICATION_APPROVED', `${this.label(app)} ${app.reference} approved`, `Your ${productName(app.productCode)} application is approved.`);
    try {
      await outcome.afterCommit?.();
    } catch (e) {
      this.logger.error(`afterCommit failed for application ${id}`, e as Error);
    }
    return this.view(app);
  }

  async decline(admin: AdminContext, id: string, body: { note?: unknown }) {
    await this.scopedFind(admin, id);
    const note = validNote(body.note);
    const now = this.clock.now();
    let from: ApplicationStatus = 'SUBMITTED';
    const app = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockOpen(tx, id);
      from = cur.status;
      const declined = await tx.application.update({
        where: { id },
        data: {
          status: 'DECLINED',
          reviewStartedAt: cur.reviewStartedAt ?? now,
          decidedAt: now,
          decidedByAdminId: admin.id,
          decidedByRole: admin.roleCode,
          decisionNote: note,
          overridden: cur.recommendation !== 'DECLINE',
        },
      });
      // ADR-0037: audit rows commit with the decision.
      await this.audit.write(
        adminAudit(admin, {
          customerId: declined.customerId,
          action: 'APPLICATION_DECLINED',
          metadata: { applicationId: id, reference: declined.reference, note, recommendation: declined.recommendation, overridden: declined.overridden },
        }),
        tx,
      );
      if (from === 'SUBMITTED') await this.statusAudit(declined, 'SUBMITTED', 'UNDER_REVIEW', tx);
      await this.statusAudit(declined, 'UNDER_REVIEW', 'DECLINED', tx);
      return declined;
    });
    await this.notifications.notify(app.customerId, 'APPLICATION_DECLINED', `${this.label(app)} ${app.reference} declined`, 'We couldn’t approve this application right now. You can apply again after 30 days.');
    return this.view(app);
  }

  /** TD §10 system event for every transition. */
  statusAudit(a: Application, from: string | null, to: string, tx?: Prisma.TransactionClient) {
    return this.audit.write(
      {
        customerId: a.customerId,
        actorType: ActorType.SYSTEM,
        action: 'APPLICATION_STATUS_CHANGED',
        metadata: { applicationId: a.id, reference: a.reference, from, to, at: istDate(this.clock.now()) },
      },
      tx,
    );
  }
}
