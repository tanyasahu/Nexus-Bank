import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ActorType, Application, Prisma, ProductAction } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { Registry } from '../../banking/common/registries';
import { BankingRuleError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { ApplicationAdminService } from '../applications/application-admin.service';
import { APPLICATION_APPROVERS, ApplicationApprover, ApproveInput, ApproveOutcome } from '../applications/application-approvers';
import { ApplicationsService } from '../applications/applications.service';
import { sandboxScore } from '../applications/recommendation';
import { PRODUCT_ACTION_HANDLERS, ProductActionHandler } from '../product-actions/product-action-handlers';
import { emiPaise, foreclosureQuote, processingFeePaise } from './loan-math';
import { LOAN_PRODUCTS, LoanProductCode, PRE_APPROVED } from './loan-products';
import { businessDate, LoanLedgerService } from './loan-ledger.service';
import { LoansService } from './loans.service';

type Tx = Prisma.TransactionClient;

/** LOAN approval: disburse in the same transaction (ADR-0021 §1, TD §3.2). */
@Injectable()
export class LoanApprover implements ApplicationApprover, OnModuleInit {
  readonly type = 'LOAN' as const;
  readonly customerLock = false;

  constructor(
    private readonly loans: LoanLedgerService,
    @Inject(APPLICATION_APPROVERS) private readonly approvers: Registry<ApplicationApprover>,
  ) {}

  onModuleInit() {
    this.approvers.register(this);
  }

  async approve(tx: Tx, app: Application, input: ApproveInput): Promise<ApproveOutcome> {
    await this.loans.usableBankAccount(tx, app.customerId, app.disbursalAccountId!, 'DISBURSAL_ACCOUNT_UNAVAILABLE');
    const loan = await this.loans.disburse(tx, app, input.now);
    return {
      status: 'DISBURSED',
      data: { loanId: loan.id, disbursedAt: input.now },
      auditMetadata: { loanId: loan.id },
      afterCommit: () => this.loans.disbursedEffects(loan.id),
    };
  }
}

/** LOAN_PREAPPROVED confirm (ADR-0021 §4, ADR-0023 §3): instant approve + disburse under the advisory lock. */
@Injectable()
export class LoanPreApprovedHandler implements ProductActionHandler, OnModuleInit {
  readonly kind = 'LOAN_PREAPPROVED' as const;
  readonly customerLock = true;

  constructor(
    private readonly prisma: PrismaService,
    private readonly service: LoansService,
    private readonly loans: LoanLedgerService,
    private readonly apps: ApplicationsService,
    private readonly review: ApplicationAdminService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(PRODUCT_ACTION_HANDLERS) private readonly handlers: Registry<ProductActionHandler>,
  ) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  async execute(tx: Tx, action: ProductAction) {
    const p = action.payload as { amountPaise: number; tenureMonths: number; disbursalAccountId: string };
    const customerId = action.customerId;
    const offer = await this.service.validatePreApproved(customerId, p, tx);
    await this.loans.usableBankAccount(tx, customerId, p.disbursalAccountId, 'ACCOUNT_NOT_ELIGIBLE');
    const now = this.clock.now();
    const amount = BigInt(p.amountPaise);
    const fee = processingFeePaise('PL', amount);
    const app = await tx.application.create({
      data: {
        reference: await this.apps.nextReference(tx, 'NXL', 'PL', now),
        customerId,
        type: 'LOAN',
        channel: 'PRE_APPROVED',
        productCode: 'PL',
        amountPaise: amount,
        tenureMonths: p.tenureMonths,
        rateBps: offer.rateBps,
        emiPaise: emiPaise(amount, offer.rateBps, p.tenureMonths),
        processingFeePaise: fee,
        purpose: PRE_APPROVED.purpose,
        disbursalAccountId: p.disbursalAccountId,
        sandboxScore: sandboxScore(customerId),
        ageYears: await this.apps.customerAge(customerId, now),
        existingEmiPaise: await this.apps.existingEmi(customerId, tx),
        recommendation: 'APPROVE',
        recommendationReasons: ['PRE_APPROVED'],
        status: 'DISBURSED',
        submittedAt: now,
        decidedAt: now,
        disbursedAt: now,
        idempotencyKey: `preapproved:${action.id}`,
      },
    });
    const loan = await this.loans.disburse(tx, app, now);
    await tx.application.update({ where: { id: app.id }, data: { loanId: loan.id } });
    return { applicationId: app.id, reference: app.reference, loanId: loan.id, creditedPaise: Number(amount - fee), feePaise: Number(fee) };
  }

  /** ADR-0037: audit rows commit with the disbursal (LOAN_DISBURSED is written by disburse()). */
  async auditInTx(tx: Tx, action: ProductAction, result: Record<string, unknown>) {
    const app = await tx.application.findUniqueOrThrow({ where: { id: result.applicationId as string } });
    await this.audit.write(
      {
        customerId: action.customerId,
        actorType: ActorType.CUSTOMER,
        actorId: action.customerId,
        action: 'LOAN_PREAPPROVED_ACCEPTED',
        metadata: { actionId: action.id, applicationId: app.id, loanId: app.loanId, amountPaise: Number(app.amountPaise) },
      },
      tx,
    );
    await this.review.statusAudit(app, null, 'APPROVED', tx);
    await this.review.statusAudit(app, 'APPROVED', 'DISBURSED', tx);
  }

  async afterDone(action: ProductAction, result: Record<string, unknown>) {
    const app = await this.prisma.application.findUniqueOrThrow({ where: { id: result.applicationId as string } });
    await this.notifications.notify(action.customerId, 'APPLICATION_APPROVED', `Loan application ${app.reference} approved`, 'Your pre-approved Personal Loan is approved.');
    await this.loans.disbursedEffects(app.loanId!);
  }
}

/** LOAN_FORECLOSE confirm (ADR-0023 §8, TD §7): loan lock → instalments → recompute → post → close. */
@Injectable()
export class LoanForecloseHandler implements ProductActionHandler, OnModuleInit {
  readonly kind = 'LOAN_FORECLOSE' as const;
  readonly customerLock = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly loans: LoanLedgerService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(PRODUCT_ACTION_HANDLERS) private readonly handlers: Registry<ProductActionHandler>,
  ) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  async execute(tx: Tx, action: ProductAction) {
    const { fromAccountId } = action.payload as { fromAccountId: string };
    const loan = await this.loans.lockLoan(tx, action.targetId!);
    if (loan.customerId !== action.customerId || loan.status !== 'ACTIVE') {
      throw new BankingRuleError('INVALID_STATE', 'This loan is already closed.');
    }
    await tx.$queryRaw`SELECT id FROM loan_instalments WHERE "loanId" = ${loan.id} ORDER BY seq FOR UPDATE`;
    const inst = await tx.loanInstalment.findMany({ where: { loanId: loan.id } });
    await this.loans.usableBankAccount(tx, action.customerId, fromAccountId, 'ACCOUNT_NOT_ELIGIBLE');
    const today = businessDate(this.clock.now());
    const q = foreclosureQuote(loan, inst, today);
    const interest = q.totalPaise - q.outstandingPrincipalPaise;
    const [funding, interestIncome] = await this.loans.systemIds();
    const entry = await this.ledger.post(
      {
        type: 'LOAN_REPAYMENT',
        description: `Loan foreclosure · ${loan.loanNumber}`,
        category: 'Loan EMI',
        lines: [
          { accountId: fromAccountId, amountPaise: -q.totalPaise, narration: `Loan foreclosure · ${loan.loanNumber}` },
          { accountId: funding, amountPaise: q.outstandingPrincipalPaise, narration: `Foreclosure principal · ${loan.loanNumber}` },
          { accountId: interestIncome, amountPaise: interest, narration: `Foreclosure interest · ${loan.loanNumber}` },
        ].filter((l) => l.amountPaise !== 0n),
      },
      tx,
    );
    await tx.loanInstalment.updateMany({ where: { loanId: loan.id, status: { in: ['SCHEDULED', 'OVERDUE'] } }, data: { status: 'CANCELLED' } });
    await tx.loan.update({
      where: { id: loan.id },
      data: { status: 'CLOSED', closeReason: 'FORECLOSED', closedOn: today, outstandingPrincipalPaise: 0n },
    });
    await tx.loanRepayment.create({
      data: {
        loanId: loan.id,
        kind: 'FORECLOSURE',
        attemptedOn: today,
        amountPaise: q.totalPaise,
        principalPaise: q.outstandingPrincipalPaise,
        interestPaise: interest,
        fromAccountId,
        status: 'SUCCESS',
        journalEntryId: entry.id,
      },
    });
    return { loanId: loan.id, paidPaise: Number(q.totalPaise), reference: entry.reference };
  }

  async auditInTx(tx: Tx, action: ProductAction, result: Record<string, unknown>) {
    await this.audit.write(
      {
        customerId: action.customerId,
        actorType: ActorType.CUSTOMER,
        actorId: action.customerId,
        action: 'LOAN_FORECLOSED',
        metadata: { actionId: action.id, loanId: result.loanId as string, paidPaise: result.paidPaise as number, reference: result.reference as string },
      },
      tx,
    );
    await this.audit.write({ customerId: action.customerId, actorType: ActorType.SYSTEM, action: 'LOAN_CLOSED', metadata: { loanId: result.loanId as string, reason: 'FORECLOSED' } }, tx);
  }

  async afterDone(action: ProductAction, result: Record<string, unknown>) {
    const loan = await this.prisma.loan.findUnique({ where: { id: result.loanId as string } });
    const productName = loan ? LOAN_PRODUCTS[loan.productCode as LoanProductCode].name : 'loan';
    await this.notifications.notify(action.customerId, 'LOAN_CLOSED', `Your ${productName} is closed`, `Foreclosed · ${loan?.loanNumber ?? ''}`.trim());
  }
}
