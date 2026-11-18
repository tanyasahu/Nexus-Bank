import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ActorType, LoanInstalment } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ComingUpItem, ComingUpProvider, COMING_UP_PROVIDERS, Registry, SCHEDULED_JOBS, ScheduledJob } from '../../banking/common/registries';
import { ACCOUNT_RESTRICTED, BankingRuleError, isFreezeError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { dateOnly, ymd } from './loan-math';
import { LOAN_PRODUCTS, LoanProductCode } from './loan-products';
import { businessDate, LoanLedgerService, rupees } from './loan-ledger.service';

type Outcome = 'PAID' | 'FAILED' | 'SKIPPED';

/**
 * TD §6 job 2 `loans.collectDue()` (slot BEFORE_TRANSFERS, so EMIs run before
 * Module 02's scheduled transfers) and the EMI "Coming up" provider (§5.1).
 */
@Injectable()
export class LoansJobs implements ScheduledJob, ComingUpProvider, OnModuleInit {
  readonly name = 'loans.collectDue';
  readonly slot = 'BEFORE_TRANSFERS' as const;
  private readonly logger = new Logger(LoansJobs.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly loans: LoanLedgerService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(SCHEDULED_JOBS) private readonly jobs: Registry<ScheduledJob>,
    @Inject(COMING_UP_PROVIDERS) private readonly comingUpProviders: Registry<ComingUpProvider>,
  ) {}

  onModuleInit() {
    this.jobs.register(this);
    this.comingUpProviders.register(this);
  }

  run() {
    return this.collectDue();
  }

  /** One attempt per due/overdue instalment per business date, oldest first per loan. */
  async collectDue() {
    const today = businessDate(this.clock.now());
    const due = await this.prisma.loanInstalment.findMany({
      where: {
        OR: [{ status: 'SCHEDULED', dueDate: { lte: today } }, { status: 'OVERDUE' }],
        AND: [{ OR: [{ lastAttemptOn: null }, { lastAttemptOn: { lt: today } }] }],
      },
      orderBy: [{ loanId: 'asc' }, { seq: 'asc' }],
    });
    const failedLoans = new Set<string>();
    const results: Record<Outcome, number> = { PAID: 0, FAILED: 0, SKIPPED: 0 };
    for (const inst of due) {
      if (failedLoans.has(inst.loanId)) continue; // TD §6: skip later instalments after a failure
      try {
        const r = await this.collectOne(inst, today);
        results[r]++;
        if (r === 'FAILED') failedLoans.add(inst.loanId);
      } catch (e) {
        this.logger.error(`EMI collection failed for instalment ${inst.id}`, e as Error);
        failedLoans.add(inst.loanId);
      }
    }
    return results;
  }

  async collectOne(candidate: LoanInstalment, today: Date): Promise<Outcome> {
    const [funding, interestIncome] = await this.loans.systemIds();
    let closed = false;
    let failure: BankingRuleError | null = null;
    let failureCode = '';
    let journalId: string | null = null;
    const loanRow = await this.prisma.loan.findUnique({ where: { id: candidate.loanId } });
    if (!loanRow) return 'SKIPPED';
    const name = LOAN_PRODUCTS[loanRow.productCode as LoanProductCode].name;
    try {
      const done = await this.prisma.$transaction(
        async (tx) => {
          const loan = await this.loans.lockLoan(tx, candidate.loanId);
          await tx.$queryRaw`SELECT id FROM loan_instalments WHERE id = ${candidate.id} FOR UPDATE`;
          const inst = await tx.loanInstalment.findUniqueOrThrow({ where: { id: candidate.id } });
          const eligible =
            loan.status === 'ACTIVE' &&
            (inst.status === 'OVERDUE' || (inst.status === 'SCHEDULED' && inst.dueDate <= today)) &&
            (!inst.lastAttemptOn || inst.lastAttemptOn < today);
          if (!eligible) return false;
          const lines = [
            { accountId: loan.repaymentAccountId, amountPaise: -inst.emiPaise, narration: `${name} EMI ${inst.seq}/${loan.tenureMonths} · ${loan.loanNumber}` },
            { accountId: funding, amountPaise: inst.principalPaise, narration: `EMI principal · ${loan.loanNumber}` },
            { accountId: interestIncome, amountPaise: inst.interestPaise, narration: `EMI interest · ${loan.loanNumber}` },
          ].filter((l) => l.amountPaise !== 0n);
          const entry = await this.ledger.post(
            { type: 'LOAN_REPAYMENT', description: `${name} EMI ${inst.seq}/${loan.tenureMonths} · ${loan.loanNumber}`, category: 'Loan EMI', lines },
            tx,
          );
          journalId = entry.id;
          await tx.loanInstalment.update({ where: { id: inst.id }, data: { status: 'PAID', paidOn: today, lastAttemptOn: today } });
          await tx.loanRepayment.create({
            data: {
              loanId: loan.id,
              instalmentId: inst.id,
              kind: 'EMI',
              attemptedOn: today,
              amountPaise: inst.emiPaise,
              principalPaise: inst.principalPaise,
              interestPaise: inst.interestPaise,
              fromAccountId: loan.repaymentAccountId,
              status: 'SUCCESS',
              journalEntryId: entry.id,
            },
          });
          const remaining = await tx.loanInstalment.count({ where: { loanId: loan.id, status: { in: ['SCHEDULED', 'OVERDUE'] } } });
          closed = remaining === 0;
          await tx.loan.update({
            where: { id: loan.id },
            data: {
              outstandingPrincipalPaise: { decrement: inst.principalPaise },
              ...(closed ? { status: 'CLOSED', closeReason: 'REPAID', closedOn: today } : {}),
            },
          });
          // ADR-0037: audit rows commit with the EMI posting.
          await this.audit.write(
            {
              customerId: loan.customerId,
              actorType: ActorType.SYSTEM,
              action: 'EMI_COLLECTED',
              metadata: { loanId: loan.id, instalmentId: inst.id, seq: inst.seq, amountPaise: Number(inst.emiPaise), journalEntryId: entry.id },
            },
            tx,
          );
          if (closed) await this.audit.write({ customerId: loan.customerId, actorType: ActorType.SYSTEM, action: 'LOAN_CLOSED', metadata: { loanId: loan.id, reason: 'REPAID' } }, tx);
          return true;
        },
        { timeout: 30_000 },
      );
      if (!done) return 'SKIPPED';
    } catch (e) {
      if (!(e instanceof BankingRuleError) || !(['INSUFFICIENT_FUNDS', 'ACCOUNT_CLOSED'].includes(e.code) || isFreezeError(e))) throw e;
      failure = e;
      failureCode = isFreezeError(e) ? ACCOUNT_RESTRICTED : e.code; // TD §2, §6.4
    }

    if (failure) {
      // Rolled back; record the failure in its own guarded write (TD §4.2, §6).
      const moved = await this.prisma.loanInstalment.updateMany({
        where: {
          id: candidate.id,
          status: { in: ['SCHEDULED', 'OVERDUE'] },
          OR: [{ lastAttemptOn: null }, { lastAttemptOn: { lt: today } }],
          loanId: candidate.loanId,
        },
        data: { status: 'OVERDUE', lastAttemptOn: today },
      });
      if (moved.count === 0) return 'SKIPPED';
      await this.prisma.loanRepayment.createMany({
        data: [
          {
            loanId: candidate.loanId,
            instalmentId: candidate.id,
            kind: 'EMI',
            attemptedOn: today,
            amountPaise: candidate.emiPaise,
            principalPaise: candidate.principalPaise,
            interestPaise: candidate.interestPaise,
            fromAccountId: loanRow.repaymentAccountId,
            status: 'FAILED',
            failureCode,
          },
        ],
        skipDuplicates: true,
      });
      await this.audit.write({
        customerId: loanRow.customerId,
        actorType: ActorType.SYSTEM,
        action: 'EMI_FAILED',
        metadata: { loanId: loanRow.id, instalmentId: candidate.id, seq: candidate.seq, amountPaise: Number(candidate.emiPaise), failureCode },
      });
      await this.notifications.notify(
        loanRow.customerId,
        'EMI_FAILED',
        `EMI ${rupees(candidate.emiPaise)} didn’t go — we’ll retry tomorrow`,
        'We’ll try again tomorrow. No penalty is charged in the sandbox.',
      );
      return 'FAILED';
    }

    await this.notifications.notify(loanRow.customerId, 'EMI_PAID', `EMI ${rupees(candidate.emiPaise)} paid`, `${name} ${loanRow.loanNumber} EMI ${candidate.seq}/${loanRow.tenureMonths}.`);
    if (closed) {
      await this.notifications.notify(loanRow.customerId, 'LOAN_CLOSED', `Your ${name} is closed`, `${loanRow.loanNumber} is fully repaid.`);
    }
    return 'PAID';
  }

  /** TD §5.1: EMIs in [from, to]; overdue instalments appear dated today. autoPay true. */
  async comingUp(customerId: string, from: string, to: string): Promise<ComingUpItem[]> {
    const rows = await this.prisma.loanInstalment.findMany({
      where: {
        status: { in: ['SCHEDULED', 'OVERDUE'] },
        dueDate: { lte: dateOnly(to) },
        loanId: { in: (await this.prisma.loan.findMany({ where: { customerId, status: 'ACTIVE' }, select: { id: true } })).map((l) => l.id) },
      },
      orderBy: { dueDate: 'asc' },
    });
    const loans = new Map(
      (await this.prisma.loan.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.loanId))] } } })).map((l) => [l.id, l]),
    );
    const items: ComingUpItem[] = [];
    for (const r of rows) {
      const due = ymd(r.dueDate);
      const date = r.status === 'OVERDUE' || due < from ? from : due;
      if (date < from || date > to) continue;
      const l = loans.get(r.loanId)!;
      items.push({
        kind: 'EMI',
        title: `${LOAN_PRODUCTS[l.productCode as LoanProductCode].name} EMI`,
        amountPaise: Number(r.emiPaise),
        date,
        autoPay: true,
        cardId: null,
        loanId: l.id,
        depositId: null,
      });
    }
    return items;
  }
}
