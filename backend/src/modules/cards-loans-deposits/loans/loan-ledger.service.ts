import { Injectable } from '@nestjs/common';
import { ActorType, Application, Loan, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { isBankAccountType } from '../../banking/common/account-types';
import { istDate, maskAccount } from '../../banking/common/money';
import { BankingRuleError } from '../../banking/common/rule-error';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { amortise, dateOnly, dueDates } from './loan-math';
import { LOAN_PRODUCTS, LoanProductCode } from './loan-products';

type Tx = Prisma.TransactionClient;

export const rupees = (paise: bigint) => {
  const r = paise / 100n;
  const p = paise % 100n;
  const s = r.toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `₹${rest ? `${rest},${last3}` : last3}${p ? `.${p.toString().padStart(2, '0')}` : ''}`;
};

/** Today's IST business date as a date-only value (TD §1). */
export const businessDate = (now: Date) => dateOnly(istDate(now));

/**
 * Loan money movements (TD §4.1): disbursal + fee in one LOAN_DISBURSAL entry,
 * EMI / foreclosure LOAN_REPAYMENT entries. Every caller is already inside a
 * transaction holding the loan (or application) lock, per the lock order in
 * TD §4.2; LedgerService then locks the accounts.
 */
@Injectable()
export class LoanLedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  systemIds() {
    return Promise.all([
      this.bootstrap.systemAccountId(SYSTEM.LOAN_FUNDING),
      this.bootstrap.systemAccountId(SYSTEM.LOAN_INTEREST),
      this.bootstrap.systemAccountId(SYSTEM.FEES),
    ]);
  }

  private async nextLoanNumber(tx: Tx) {
    const c = await tx.referenceCounter.upsert({ where: { key: 'LOAN' }, create: { key: 'LOAN', value: 1 }, update: { value: { increment: 1 } } });
    return `LN${String(c.value).padStart(10, '0')}`;
  }

  /** The disbursal account must still be the customer's ACTIVE bank account. */
  async usableBankAccount(tx: Tx, customerId: string, accountId: string, code: string) {
    const a = await tx.account.findFirst({ where: { id: accountId, customerId } });
    if (!a || !isBankAccountType(a.type) || a.status !== 'ACTIVE') {
      throw new BankingRuleError(code, 'The chosen account can’t receive this loan any more.');
    }
    return a;
  }

  /**
   * Approval-time disbursal (ADR-0023 §4): LOAN_FUNDING −P → account +P,
   * account −F → FEE_INCOME +F in ONE entry; the schedule is stored.
   */
  async disburse(tx: Tx, app: Application, now: Date): Promise<Loan> {
    const code = app.productCode as LoanProductCode;
    const product = LOAN_PRODUCTS[code];
    const P = app.amountPaise!;
    const F = app.processingFeePaise ?? 0n;
    const [funding, , fees] = await this.systemIds();
    const loanNumber = await this.nextLoanNumber(tx);
    const lines = [
      { accountId: funding, amountPaise: -P, narration: `Loan disbursal · ${loanNumber}` },
      { accountId: app.disbursalAccountId!, amountPaise: P, narration: `${product.name} disbursed · ${loanNumber}` },
    ];
    if (F > 0n) {
      lines.push({ accountId: app.disbursalAccountId!, amountPaise: -F, narration: `Processing fee · ${loanNumber}` });
      lines.push({ accountId: fees, amountPaise: F, narration: `Processing fee · ${loanNumber}` });
    }
    const entry = await this.ledger.post({ type: 'LOAN_DISBURSAL', description: `${product.name} disbursed · ${loanNumber}`, lines }, tx);
    const disbursedOn = businessDate(now);
    const { emiDay, dates } = dueDates(disbursedOn, app.tenureMonths!);
    const rows = amortise(P, app.rateBps!, app.tenureMonths!);
    const loan = await tx.loan.create({
      data: {
        loanNumber,
        customerId: app.customerId,
        applicationId: app.id,
        productCode: app.productCode,
        preApproved: app.channel === 'PRE_APPROVED',
        principalPaise: P,
        rateBps: app.rateBps!,
        tenureMonths: app.tenureMonths!,
        emiPaise: rows[0].emiPaise,
        processingFeePaise: F,
        emiDay,
        repaymentAccountId: app.disbursalAccountId!,
        disbursedOn,
        disbursalJournalId: entry.id,
        outstandingPrincipalPaise: P,
      },
    });
    await tx.loanInstalment.createMany({
      data: rows.map((r, i) => ({ loanId: loan.id, dueDate: dates[i], ...r })),
    });
    // ADR-0037: the LOAN_DISBURSED audit row commits with the disbursal.
    await this.audit.write(
      {
        customerId: loan.customerId,
        actorType: ActorType.SYSTEM,
        action: 'LOAN_DISBURSED',
        metadata: {
          loanId: loan.id,
          loanNumber: loan.loanNumber,
          applicationId: loan.applicationId,
          principalPaise: Number(loan.principalPaise),
          feePaise: Number(loan.processingFeePaise),
          accountId: loan.repaymentAccountId,
        },
      },
      tx,
    );
    return loan;
  }

  /** After commit: LOAN_DISBURSED notification (the audit row is written in the disbursal tx, ADR-0037). */
  async disbursedEffects(loanId: string) {
    const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    const account = await this.prisma.account.findUniqueOrThrow({ where: { id: loan.repaymentAccountId } });
    await this.notifications.notify(
      loan.customerId,
      'LOAN_DISBURSED',
      `${rupees(loan.principalPaise - loan.processingFeePaise)} credited to ${maskAccount(account.accountNumber)}`,
      `Your ${LOAN_PRODUCTS[loan.productCode as LoanProductCode].name} ${loan.loanNumber} is disbursed.`,
    );
  }

  /** Locks the loan row then its open instalments by seq (TD §4.2 order 4 → 5). */
  async lockLoan(tx: Tx, loanId: string) {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${loanId} FOR UPDATE`;
    return tx.loan.findUniqueOrThrow({ where: { id: loanId } });
  }

  get now() {
    return this.clock.now();
  }
}
