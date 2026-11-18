import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, EmploymentType, Loan, LoanInstalment, ProductCode } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AccountsService } from '../../banking/accounts/accounts.service';
import { maskAccount, toNum } from '../../banking/common/money';
import { BankingRuleError } from '../../banking/common/rule-error';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { toSummary } from '../applications/application-view';
import { ApplicationsService } from '../applications/applications.service';
import { foirBps, loanRecommendation, sandboxScore } from '../applications/recommendation';
import { lockCustomer, ProductActionsService } from '../product-actions/product-actions.service';
import { amortise, eligibility, emiPaise, foreclosureQuote, offeredRateBps, preApprovedOffer, processingFeePaise, ymd } from './loan-math';
import { LOAN_PRODUCTS, LoanProductCode, PRE_APPROVED } from './loan-products';
import { businessDate } from './loan-ledger.service';

export interface ApplyLoanInput {
  productCode: LoanProductCode;
  amountPaise: number;
  tenureMonths: number;
  purpose: string;
  employmentType: EmploymentType;
  monthlyIncomePaise: number;
  disbursalAccountId: string;
  consent: boolean;
}

export const ruleAmount = (min: bigint, max: bigint, amount: bigint) => {
  if (amount % 100n !== 0n || amount < min || amount > max) {
    throw new BankingRuleError('AMOUNT_OUT_OF_RANGE', `Choose a whole-rupee amount between ₹${min / 100n} and ₹${max / 100n}.`);
  }
};
export const ruleTenure = (min: number, max: number, n: number) => {
  if (!Number.isInteger(n) || n < min || n > max) throw new BankingRuleError('TENURE_OUT_OF_RANGE', `Choose a tenure of ${min}–${max} months.`);
};

/** Loans customer API (TD §5.4) plus the loan submit of §5.3. */
@Injectable()
export class LoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly apps: ApplicationsService,
    private readonly actions: ProductActionsService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  products() {
    return Object.values(LOAN_PRODUCTS).map((p) => ({
      code: p.code,
      name: p.name,
      tagline: p.tagline,
      rateFromBps: p.rateFromBps,
      maxAmountPaise: Number(p.maxAmountPaise),
      minAmountPaise: Number(p.minAmountPaise),
      minTenureMonths: p.minTenureMonths,
      maxTenureMonths: p.maxTenureMonths,
      processingFee: { kind: p.processingFee.kind, bps: p.processingFee.bps, amountPaise: toNum(p.processingFee.amountPaise) },
      feeText: p.feeText,
      tenureText: p.tenureText,
    }));
  }

  private async hasActivePreApproved(customerId: string, tx: { loan: PrismaService['loan'] } = this.prisma) {
    return (await tx.loan.count({ where: { customerId, preApproved: true, status: 'ACTIVE' } })) > 0;
  }

  async preApproved(customerId: string) {
    const offer = preApprovedOffer(sandboxScore(customerId));
    const active = offer ? await this.hasActivePreApproved(customerId) : false;
    const eligible = !!offer && !active;
    return {
      eligible,
      ineligibleReason: !offer ? 'SCORE_TOO_LOW' : active ? 'ACTIVE_PREAPPROVED_LOAN' : null,
      maxAmountPaise: eligible ? Number(offer!.maxAmountPaise) : null,
      minAmountPaise: Number(PRE_APPROVED.minAmountPaise),
      rateBps: eligible ? offer!.rateBps : null,
      minTenureMonths: PRE_APPROVED.minTenureMonths,
      maxTenureMonths: PRE_APPROVED.maxTenureMonths,
      feeBps: PRE_APPROVED.feeBps,
    };
  }

  emi(amountPaise: number, tenureMonths: number, rateBps: number) {
    const rows = amortise(BigInt(amountPaise), rateBps, tenureMonths);
    const totalInterest = rows.reduce((s, r) => s + r.interestPaise, 0n);
    return {
      emiPaise: Number(emiPaise(BigInt(amountPaise), rateBps, tenureMonths)),
      totalInterestPaise: Number(totalInterest),
      totalPayablePaise: Number(BigInt(amountPaise) + totalInterest),
      schedulePreview: rows.slice(0, 12).map((r) => ({
        seq: r.seq,
        emiPaise: Number(r.emiPaise),
        principalPaise: Number(r.principalPaise),
        interestPaise: Number(r.interestPaise),
        closingPrincipalPaise: Number(r.closingPrincipalPaise),
      })),
    };
  }

  async eligibility(customerId: string, productCode: LoanProductCode, monthlyIncomePaise: number, tenureMonths: number) {
    const p = LOAN_PRODUCTS[productCode];
    ruleTenure(p.minTenureMonths, p.maxTenureMonths, tenureMonths);
    const score = sandboxScore(customerId);
    const rate = offeredRateBps(productCode, score);
    const existing = await this.apps.existingEmi(customerId);
    const e = eligibility({ productCode, monthlyIncomePaise: BigInt(monthlyIncomePaise), existingEmiPaise: existing, tenureMonths, rateBps: rate });
    return {
      sandboxScore: score,
      offeredRateBps: rate,
      existingEmiPaise: Number(existing),
      maxEmiPaise: Number(e.maxEmiPaise),
      maxEligibleAmountPaise: Number(e.maxEligibleAmountPaise),
      productMaxAmountPaise: Number(e.productMaxAmountPaise),
    };
  }

  /** POST /loans/applications (TD §5.3; ADR-0021 §2, §6; ADR-0023 §2 rate fixed at submit). */
  async apply(customerId: string, dto: ApplyLoanInput, idempotencyKey: string) {
    const p = LOAN_PRODUCTS[dto.productCode];
    if (dto.consent !== true) throw new BankingRuleError('CONSENT_REQUIRED', 'Please agree to the terms to continue.');
    const amount = BigInt(dto.amountPaise);
    ruleAmount(p.minAmountPaise, p.maxAmountPaise, amount);
    ruleTenure(p.minTenureMonths, p.maxTenureMonths, dto.tenureMonths);
    await this.accounts.owned(customerId, dto.disbursalAccountId); // 404 | ACCOUNT_NOT_ELIGIBLE
    const now = this.clock.now();
    const score = sandboxScore(customerId);
    const rate = offeredRateBps(dto.productCode, score);
    const emi = emiPaise(amount, rate, dto.tenureMonths);
    const income = BigInt(dto.monthlyIncomePaise);
    const age = await this.apps.customerAge(customerId, now);
    const app = await this.prisma.$transaction(async (tx) => {
      await lockCustomer(tx, customerId);
      await this.apps.assertCanApply(tx, customerId, dto.productCode as ProductCode, now);
      const existing = await this.apps.existingEmi(customerId, tx);
      const rec = loanRecommendation({ ageYears: age, score, existingEmiPaise: existing, proposedEmiPaise: emi, monthlyIncomePaise: income });
      return tx.application.create({
        data: {
          reference: await this.apps.nextReference(tx, 'NXL', dto.productCode, now),
          customerId,
          type: 'LOAN',
          channel: 'STANDARD',
          productCode: dto.productCode,
          amountPaise: amount,
          tenureMonths: dto.tenureMonths,
          rateBps: rate,
          emiPaise: emi,
          processingFeePaise: processingFeePaise(dto.productCode, amount),
          purpose: dto.purpose.trim(),
          disbursalAccountId: dto.disbursalAccountId,
          employmentType: dto.employmentType,
          monthlyIncomePaise: income,
          sandboxScore: score,
          ageYears: age,
          existingEmiPaise: existing,
          foirBps: foirBps(existing, emi, income),
          recommendation: rec.recommendation,
          recommendationReasons: rec.reasons,
          submittedAt: now,
          idempotencyKey,
        },
      });
    });
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'APPLICATION_SUBMITTED',
      metadata: { applicationId: app.id, reference: app.reference, type: 'LOAN', productCode: app.productCode, amountPaise: dto.amountPaise },
    });
    await this.notifications.notify(customerId, 'APPLICATION_SUBMITTED', `Loan application ${app.reference} submitted`, `We’ve received your ${p.name} application.`);
    return toSummary(app);
  }

  /** Validates a pre-approved request against the state now (used at create AND at confirm). */
  async validatePreApproved(
    customerId: string,
    input: { amountPaise: number; tenureMonths: number; disbursalAccountId: string },
    tx: { loan: PrismaService['loan'] } = this.prisma,
  ) {
    const offer = preApprovedOffer(sandboxScore(customerId));
    if (!offer || (await this.hasActivePreApproved(customerId, tx))) {
      throw new BankingRuleError('NOT_ELIGIBLE', 'The pre-approved offer isn’t available right now.');
    }
    ruleAmount(PRE_APPROVED.minAmountPaise, offer.maxAmountPaise, BigInt(input.amountPaise));
    ruleTenure(PRE_APPROVED.minTenureMonths, PRE_APPROVED.maxTenureMonths, input.tenureMonths);
    return offer;
  }

  async createPreApproved(customerId: string, input: { amountPaise: number; tenureMonths: number; disbursalAccountId: string }, key: string) {
    await this.validatePreApproved(customerId, input);
    await this.accounts.owned(customerId, input.disbursalAccountId);
    return this.actions.create(customerId, 'LOAN_PREAPPROVED', null, { ...input }, key);
  }

  private async owned(customerId: string, id: string) {
    const loan = await this.prisma.loan.findFirst({ where: { id, customerId } });
    if (!loan) throw new NotFoundException('Loan not found.');
    return loan;
  }

  private summary(loan: Loan, inst: LoanInstalment[]) {
    const next = inst.filter((i) => i.status === 'SCHEDULED' || i.status === 'OVERDUE').sort((a, b) => a.seq - b.seq)[0];
    return {
      id: loan.id,
      loanNumber: loan.loanNumber,
      productCode: loan.productCode,
      productName: LOAN_PRODUCTS[loan.productCode as LoanProductCode].name,
      rateBps: loan.rateBps,
      principalPaise: Number(loan.principalPaise),
      outstandingPrincipalPaise: Number(loan.outstandingPrincipalPaise),
      paidPercent: Number(((loan.principalPaise - loan.outstandingPrincipalPaise) * 100n) / loan.principalPaise),
      emiPaise: Number(loan.emiPaise),
      nextEmiDate: loan.status === 'ACTIVE' && next ? ymd(next.dueDate) : null,
      instalmentsPaid: inst.filter((i) => i.status === 'PAID').length,
      tenureMonths: loan.tenureMonths,
      status: loan.status,
      overdue: inst.some((i) => i.status === 'OVERDUE'),
      disbursedOn: ymd(loan.disbursedOn),
    };
  }

  async list(customerId: string) {
    const loans = await this.prisma.loan.findMany({ where: { customerId }, orderBy: { disbursedOn: 'desc' } });
    const inst = await this.prisma.loanInstalment.findMany({ where: { loanId: { in: loans.map((l) => l.id) } } });
    return loans.map((l) => this.summary(l, inst.filter((i) => i.loanId === l.id)));
  }

  async get(customerId: string, id: string) {
    const loan = await this.owned(customerId, id);
    const [inst, account, app] = await Promise.all([
      this.prisma.loanInstalment.findMany({ where: { loanId: id } }),
      this.prisma.account.findUniqueOrThrow({ where: { id: loan.repaymentAccountId } }),
      this.prisma.application.findUniqueOrThrow({ where: { id: loan.applicationId } }),
    ]);
    return {
      ...this.summary(loan, inst),
      repaymentAccount: { id: account.id, accountNumberMasked: maskAccount(account.accountNumber) },
      applicationReference: app.reference,
      processingFeePaise: Number(loan.processingFeePaise),
      closeReason: loan.closeReason,
      closedOn: loan.closedOn ? ymd(loan.closedOn) : null,
      totalInterestPaise: Number(inst.reduce((s, i) => s + i.interestPaise, 0n)),
    };
  }

  async schedule(customerId: string, id: string) {
    await this.owned(customerId, id);
    const rows = await this.prisma.loanInstalment.findMany({ where: { loanId: id }, orderBy: { seq: 'asc' } });
    return {
      rows: rows.map((r) => ({
        seq: r.seq,
        dueDate: ymd(r.dueDate),
        emiPaise: Number(r.emiPaise),
        principalPaise: Number(r.principalPaise),
        interestPaise: Number(r.interestPaise),
        closingPrincipalPaise: Number(r.closingPrincipalPaise),
        status: r.status,
      })),
    };
  }

  async repayments(customerId: string, id: string, page: number, pageSize: number) {
    await this.owned(customerId, id);
    const [rows, total] = await Promise.all([
      this.prisma.loanRepayment.findMany({
        where: { loanId: id },
        orderBy: [{ attemptedOn: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.loanRepayment.count({ where: { loanId: id } }),
    ]);
    const journals = await this.prisma.journalEntry.findMany({
      where: { id: { in: rows.map((r) => r.journalEntryId).filter((x): x is string => !!x) } },
      select: { id: true, reference: true },
    });
    const ref = new Map(journals.map((j) => [j.id, j.reference]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        attemptedOn: ymd(r.attemptedOn),
        amountPaise: Number(r.amountPaise),
        principalPaise: Number(r.principalPaise),
        interestPaise: Number(r.interestPaise),
        status: r.status,
        failureCode: r.failureCode,
        reference: r.journalEntryId ? (ref.get(r.journalEntryId) ?? null) : null,
      })),
      total,
    };
  }

  async foreclosureQuote(customerId: string, id: string) {
    const loan = await this.owned(customerId, id);
    if (loan.status !== 'ACTIVE') throw new BankingRuleError('INVALID_STATE', 'This loan is already closed.');
    const today = businessDate(this.clock.now());
    const inst = await this.prisma.loanInstalment.findMany({ where: { loanId: id } });
    const q = foreclosureQuote(loan, inst, today);
    return {
      asOf: ymd(today),
      outstandingPrincipalPaise: Number(q.outstandingPrincipalPaise),
      dueUnpaidInterestPaise: Number(q.dueUnpaidInterestPaise),
      brokenPeriodDays: q.brokenPeriodDays,
      brokenPeriodInterestPaise: Number(q.brokenPeriodInterestPaise),
      totalPaise: Number(q.totalPaise),
      feePaise: 0,
    };
  }

  async createForeclose(customerId: string, id: string, fromAccountId: string, key: string) {
    const quote = await this.foreclosureQuote(customerId, id); // 404 | INVALID_STATE
    const from = await this.accounts.owned(customerId, fromAccountId); // 404 | ACCOUNT_NOT_ELIGIBLE
    if (from.balancePaise + from.overdraftLimitPaise - from.holdPaise < BigInt(quote.totalPaise)) {
      throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account to close the loan.');
    }
    return this.actions.create(customerId, 'LOAN_FORECLOSE', id, { fromAccountId }, key);
  }
}
