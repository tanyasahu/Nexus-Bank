import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ActorType, Application, Card, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { istDate, newCreditCardAccountNumber } from '../../banking/common/money';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { BankingRuleError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { APPLICATION_APPROVERS, ApplicationApprover, ApproveInput, ApproveOutcome } from '../applications/application-approvers';
import { Registry } from '../../banking/common/registries';
import { toSummary } from '../applications/application-view';
import { sandboxScore } from '../applications/recommendation';
import { ApplicationsService } from '../applications/applications.service';
import { lockCustomer } from '../product-actions/product-actions.service';
import {
  CARD_LIMIT_MAX_PAISE,
  CARD_LIMIT_MIN_PAISE,
  CARD_LIMIT_STEP_PAISE,
  cardRecommendation,
  defaultLimits,
} from './card-rules';
import { JOINING_FEE_PAISE } from './cards.constants';
import { expiryFor, freshPanLast4 } from './cards.service';

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;

export interface CardApplyInput {
  productCode: string;
  employmentType: 'SALARIED' | 'SELF_EMPLOYED' | 'STUDENT' | 'OTHER';
  monthlyIncomePaise: number;
  consent?: boolean;
}

/**
 * Credit card applications (TD §5.3, §5.6; ADR-0020 §8, ADR-0021). Submission
 * and the card-specific part of an admin approval; the shared admin review
 * controller (applications/) calls `validateLimit` / `issueOnApprove` /
 * `afterIssued` for type CREDIT_CARD.
 */
@Injectable()
export class CardApplicationsService implements ApplicationApprover, OnModuleInit {
  readonly type = 'CREDIT_CARD' as const;
  /** CARD_EXISTS is re-checked at approval under the per-customer lock (ADR-0020 §8). */
  readonly customerLock = true;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly apps: ApplicationsService,
    private readonly customerStatus: CustomerStatusService,
    @Inject(APPLICATION_APPROVERS) private readonly approvers: Registry<ApplicationApprover>,
  ) {}

  onModuleInit() {
    this.approvers.register(this);
  }

  /** ApplicationApprover for CREDIT_CARD: card issued + joining fee; the application ends APPROVED (TD §3.2). */
  async approve(tx: Tx, app: Application, input: ApproveInput): Promise<ApproveOutcome> {
    const limit = this.resolveLimit(app, input.creditLimitPaise);
    const card = await this.issueOnApprove(tx, app, limit);
    return {
      status: 'APPROVED',
      data: { cardId: card.id, approvedLimitPaise: limit },
      auditMetadata: { creditLimitPaise: Number(limit), cardId: card.id },
      afterCommit: () => this.afterIssued(card, limit),
    };
  }

  /** One non-blocked credit card per customer (ADR-0020 §8). Call under the per-customer advisory lock. */
  private async assertNoActiveCredit(tx: Tx, customerId: string) {
    const n = await tx.card.count({ where: { customerId, kind: 'CREDIT', status: { not: 'BLOCKED' } } });
    if (n > 0) throw new BankingRuleError('CARD_EXISTS', 'You already have a NEXUS credit card.');
  }

  private async nextReference(tx: Tx, now: Date) {
    const yymm = istDate(now).slice(2, 7).replace('-', '');
    const key = `NXC-CC-${yymm}`;
    const rows = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO reference_counters (key, value) VALUES (${key}, 1)
      ON CONFLICT (key) DO UPDATE SET value = reference_counters.value + 1
      RETURNING value`;
    return `${key}-${String(rows[0].value).padStart(5, '0')}`;
  }

  async apply(customerId: string, dto: CardApplyInput, idempotencyKey: string) {
    if (dto.consent !== true) throw new BankingRuleError('CONSENT_REQUIRED', 'Please agree to the terms to apply.');
    if (dto.productCode !== 'CC_SIGNATURE') throw new BankingRuleError('PRODUCT_UNAVAILABLE', 'This card isn’t available in the sandbox.');
    const now = this.clock.now();
    const today = istDate(now);
    const income = BigInt(dto.monthlyIncomePaise);

    const app = await this.prisma.$transaction(
      async (tx) => {
        await lockCustomer(tx, customerId);
        await this.customerStatus.assertActive(customerId, tx);
        await this.assertNoActiveCredit(tx, customerId);
        const open = await tx.application.count({ where: { customerId, productCode: 'CC_SIGNATURE', status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } });
        if (open) throw new BankingRuleError('APPLICATION_OPEN', 'You already have a credit card application in progress.');
        const recent = await tx.application.count({
          where: { customerId, productCode: 'CC_SIGNATURE', status: 'DECLINED', decidedAt: { gt: new Date(now.getTime() - 30 * DAY) } },
        });
        if (recent) throw new BankingRuleError('REAPPLY_TOO_SOON', 'You can apply again 30 days after a declined application.');

        const age = await this.apps.customerAge(customerId, now); // approved KYC only, as for loans (N4)
        const score = sandboxScore(customerId);
        const rec = cardRecommendation({ ageYears: age, score, monthlyIncomePaise: income });
        const existingEmi = await tx.loan.aggregate({ _sum: { emiPaise: true }, where: { customerId, status: 'ACTIVE' } });
        return tx.application.create({
          data: {
            reference: await this.nextReference(tx, now),
            customerId,
            type: 'CREDIT_CARD',
            productCode: 'CC_SIGNATURE',
            employmentType: dto.employmentType,
            monthlyIncomePaise: income,
            sandboxScore: score,
            ageYears: age,
            existingEmiPaise: existingEmi._sum.emiPaise ?? 0n,
            recommendation: rec.recommendation,
            recommendationReasons: rec.reasons,
            recommendedLimitPaise: rec.recommendedLimitPaise,
            submittedAt: now,
            idempotencyKey,
          },
        });
      },
      { timeout: 30_000 },
    );
    await this.notifications.notify(customerId, 'APPLICATION_SUBMITTED', `Credit card application ${app.reference} submitted`, 'We’ll let you know when it has been reviewed.');
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'APPLICATION_SUBMITTED',
      metadata: { applicationId: app.id, reference: app.reference, type: 'CREDIT_CARD', productCode: 'CC_SIGNATURE' },
    });
    return toSummary(app);
  }

  /** ADR-0021 §3: ₹30,000–₹10,00,000 in ₹10,000 steps; defaults to the recommended limit. */
  resolveLimit(app: Application, creditLimitPaise?: number | null): bigint {
    const limit = creditLimitPaise === undefined || creditLimitPaise === null ? app.recommendedLimitPaise ?? CARD_LIMIT_MIN_PAISE : BigInt(creditLimitPaise);
    if (limit < CARD_LIMIT_MIN_PAISE || limit > CARD_LIMIT_MAX_PAISE) {
      throw new BankingRuleError('LIMIT_OUT_OF_RANGE', 'The credit limit must be between ₹30,000 and ₹10,00,000.');
    }
    if (limit % CARD_LIMIT_STEP_PAISE !== 0n) throw new BankingRuleError('LIMIT_STEP', 'The credit limit must be in steps of ₹10,000.');
    return limit;
  }

  /**
   * Inside the approval transaction, after the caller took the per-customer
   * advisory lock and the application row lock (TD §5.6): re-checks
   * CARD_EXISTS, opens the CREDIT_CARD ledger account (limit = overdraft),
   * issues the card and posts the ₹2,500 joining fee. Returns the card; the
   * caller sets Application.status/cardId/approvedLimitPaise.
   */
  async issueOnApprove(tx: Tx, app: Application, limit: bigint): Promise<Card> {
    await this.assertNoActiveCredit(tx, app.customerId);
    const customer = await tx.customer.findUniqueOrThrow({ where: { id: app.customerId } });
    const now = this.clock.now();
    let accountNumber = newCreditCardAccountNumber();
    while (await tx.account.findUnique({ where: { accountNumber } })) accountNumber = newCreditCardAccountNumber();
    const account = await tx.account.create({
      data: { customerId: app.customerId, type: 'CREDIT_CARD', accountNumber, overdraftLimitPaise: limit, openedAt: now },
    });
    const limits = defaultLimits('CREDIT', limit);
    const card = await tx.card.create({
      data: {
        customerId: app.customerId,
        kind: 'CREDIT',
        product: 'SIGNATURE_CREDIT',
        panLast4: await freshPanLast4(tx, app.customerId),
        holderName: `${customer.firstName} ${customer.lastName}`.toUpperCase(),
        ...expiryFor(now),
        accountId: account.id,
        atmLimitPaise: limits.atm,
        posLimitPaise: limits.pos,
        onlineLimitPaise: limits.online,
        contactlessLimitPaise: limits.contactless,
        issuedAt: now,
        applicationId: app.id,
      },
    });
    await this.ledger.post(
      {
        type: 'FEE',
        description: 'Joining fee · Signature Credit Card',
        lines: [
          { accountId: account.id, amountPaise: -JOINING_FEE_PAISE, narration: 'Joining fee · Signature Credit Card' },
          { accountId: await this.bootstrap.systemAccountId(SYSTEM.FEES), amountPaise: JOINING_FEE_PAISE, narration: 'Joining fee · Signature Credit Card' },
        ],
      },
      tx,
    );
    // ADR-0037: the CARD_ISSUED audit row commits with the issue and the joining fee.
    await this.audit.write(
      {
        customerId: card.customerId,
        actorType: ActorType.SYSTEM,
        action: 'CARD_ISSUED',
        metadata: { cardId: card.id, kind: 'CREDIT', accountId: card.accountId, panLast4: card.panLast4, reason: 'APPLICATION', applicationId: card.applicationId, creditLimitPaise: Number(limit) },
      },
      tx,
    );
    return card;
  }

  /** After commit: CARD_ISSUED notification (the audit row is written in the approval tx, ADR-0037). */
  async afterIssued(card: Card, limit: bigint) {
    await this.notifications.notify(card.customerId, 'CARD_ISSUED', `Your Signature Credit Card ••${card.panLast4} is ready`, `Credit limit ₹${(Number(limit) / 100).toLocaleString('en-IN')}. A ₹2,500 joining fee has been charged.`);
  }
}
