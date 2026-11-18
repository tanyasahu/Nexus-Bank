import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ActorType, Deposit, DepositProduct, InterestPayout, JournalType, Prisma, ProductAction } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { AccountsService } from '../../banking/accounts/accounts.service';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { isBankAccountType } from '../../banking/common/account-types';
import { depositAccountNumber, maskAccount, toNum } from '../../banking/common/money';
import { Registry } from '../../banking/common/registries';
import { BankingRuleError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { ConfirmBody, PRODUCT_ACTION_HANDLERS, ProductActionHandler } from '../product-actions/product-action-handlers';
import { ProductActionsService } from '../product-actions/product-actions.service';
import {
  Day,
  addMonthsClamped,
  dayFromIstInstant,
  dayFromStored,
  fdMaturityDay,
  fdSlabBps,
  fyStartDay,
  monthsHeld,
  prematureRateBps,
  prematureSettlement,
  projectDeposit,
  rdDueDay,
  rdMaturityDay,
  rdSlabBps,
  storedDate,
  TAX_SAVER_RATE_BPS,
  ymd,
} from './deposit-math';
import {
  DEPOSIT_PRODUCTS,
  DEPOSIT_RATES,
  FD_MAX_MONTHS,
  FD_MIN_PAISE,
  PRODUCT_NAMES,
  QUARTERLY_MIN_MONTHS,
  RD_MAX_MONTHS,
  RD_MAX_PAISE,
  RD_MIN_MONTHS,
  RD_MIN_PAISE,
  RD_STEP_PAISE,
  TAX_SAVER_FY_CAP_PAISE,
  TAX_SAVER_MONTHS,
} from './deposit-products';

type Tx = Prisma.TransactionClient;

export interface DepositRequest {
  product: DepositProduct;
  payout?: InterestPayout;
  amountPaise?: number;
  instalmentPaise?: number;
  tenureMonths: number;
  tenureDays?: number;
}

export interface DepositPlan {
  product: DepositProduct;
  payout: InterestPayout;
  rateBps: number;
  amountPaise: bigint; // FD amount or RD instalment
  tenureMonths: number;
  tenureDays: number;
  openedOn: Day;
  maturityDay: Day;
  principalPaise: bigint;
  projectedMaturityPaise: bigint;
  projectedInterestPaise: bigint;
  quarterlyPayoutEstimatePaise: bigint | null;
  taxSaverRemainingThisFyPaise: bigint | null;
}

export const inr = (paise: bigint) =>
  `₹${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: Number(paise % 100n) === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
export const kindLabel = (p: DepositProduct) => (p === 'RECURRING' ? 'RD' : 'FD');

/**
 * Deposits (cards-loans-deposits TD §5.5, §6, §7; ADR-0024). Owns quote,
 * open (DEPOSIT_OPEN), list/detail and premature withdrawal
 * (DEPOSIT_PREMATURE). Scheduler jobs live in DepositsJobs.
 */
@Injectable()
export class DepositsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly accounts: AccountsService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
    private readonly actions: ProductActionsService,
    @Inject(PRODUCT_ACTION_HANDLERS) private readonly handlers: Registry<ProductActionHandler>,
  ) {}

  onModuleInit() {
    const open: ProductActionHandler = {
      kind: 'DEPOSIT_OPEN',
      customerLock: true, // Tax Saver FY cap (TD §4.2)
      execute: (tx, action) => this.executeOpen(tx, action),
      auditInTx: (tx, action, result) => this.auditOpen(tx, action, result),
      afterDone: (action, result) => this.afterOpen(action, result),
    };
    const premature: ProductActionHandler = {
      kind: 'DEPOSIT_PREMATURE',
      customerLock: false,
      execute: (tx, action, body) => this.executePremature(tx, action, body),
      auditInTx: (tx, action, result) => this.auditPremature(tx, action, result),
      afterDone: (action, result) => this.afterPremature(action, result),
    };
    this.handlers.register(open);
    this.handlers.register(premature);
  }

  today(): Day {
    return dayFromIstInstant(this.clock.now());
  }

  products() {
    return DEPOSIT_PRODUCTS;
  }

  rates() {
    return DEPOSIT_RATES;
  }

  // ---------------------------------------------------------------- quote / validation

  private async taxSaverUsed(db: Tx | PrismaService, customerId: string, today: Day) {
    const r = await db.deposit.aggregate({
      where: { customerId, product: 'TAX_SAVER_FD', openedOn: { gte: storedDate(fyStartDay(today)) } },
      _sum: { principalPaise: true },
    });
    return r._sum.principalPaise ?? 0n;
  }

  /** Every quote rule (TD §5.5 422 list). Runs at quote, at create, and again at confirm. */
  async plan(customerId: string, req: DepositRequest, today: Day, db: Tx | PrismaService = this.prisma): Promise<DepositPlan> {
    const isRd = req.product === 'RECURRING';
    const raw = isRd ? req.instalmentPaise : req.amountPaise;
    if (raw === undefined || raw === null) {
      throw new BadRequestException(isRd ? 'instalmentPaise is required for a recurring deposit.' : 'amountPaise is required for a fixed deposit.');
    }
    const amount = BigInt(raw);
    const months = req.tenureMonths;
    const days = req.tenureDays ?? 0;
    const payout: InterestPayout = req.payout ?? 'CUMULATIVE';
    const tenureError = () => new BankingRuleError('TENURE_OUT_OF_RANGE', 'Choose a tenure this deposit allows.');

    let rateBps: number;
    let maturityDay: Day;
    if (isRd) {
      if (amount < RD_MIN_PAISE) throw new BankingRuleError('AMOUNT_TOO_LOW', 'The minimum instalment is ₹500 a month.');
      if (amount % RD_STEP_PAISE !== 0n) throw new BankingRuleError('INSTALMENT_STEP', 'The instalment must be a multiple of ₹100.');
      if (amount > RD_MAX_PAISE) throw new BankingRuleError('AMOUNT_TOO_HIGH', 'The maximum instalment is ₹1,00,000 a month.');
      if (days !== 0 || months < RD_MIN_MONTHS || months > RD_MAX_MONTHS) throw tenureError();
      if (payout !== 'CUMULATIVE') throw new BankingRuleError('PAYOUT_NOT_ALLOWED', 'A recurring deposit pays its interest at maturity.');
      rateBps = rdSlabBps(months)!;
      maturityDay = rdMaturityDay(today, months);
    } else {
      if (amount < FD_MIN_PAISE) throw new BankingRuleError('AMOUNT_TOO_LOW', 'The minimum deposit is ₹10,000.');
      if (req.product === 'TAX_SAVER_FD') {
        if (months !== TAX_SAVER_MONTHS || days !== 0) throw tenureError();
        rateBps = TAX_SAVER_RATE_BPS;
        maturityDay = fdMaturityDay(today, months, 0);
      } else {
        maturityDay = fdMaturityDay(today, months, days);
        const totalDays = maturityDay - today;
        if (months > FD_MAX_MONTHS || totalDays < 7 || maturityDay > addMonthsClamped(today, FD_MAX_MONTHS)) throw tenureError();
        rateBps = fdSlabBps(totalDays)!;
      }
      if (payout === 'QUARTERLY' && maturityDay < addMonthsClamped(today, QUARTERLY_MIN_MONTHS)) {
        throw new BankingRuleError('PAYOUT_NOT_ALLOWED', 'Quarterly payout needs a tenure of at least 6 months.');
      }
    }

    let remaining: bigint | null = null;
    if (req.product === 'TAX_SAVER_FD') {
      remaining = TAX_SAVER_FY_CAP_PAISE - (await this.taxSaverUsed(db, customerId, today));
      if (remaining < 0n) remaining = 0n;
      if (amount > remaining) {
        throw new BankingRuleError('TAX_SAVER_FY_CAP', `You can put up to ${inr(remaining)} more in Tax Saver FDs this financial year.`, {
          remainingPaise: Number(remaining),
        });
      }
    }

    const p = projectDeposit({ product: req.product, payout, amountPaise: amount, openedOn: today, maturityDay, rateBps, instalments: isRd ? months : undefined });
    // Estimate = the first full calendar quarter's payout (or the first payout when there is none).
    let estimate: bigint | null = null;
    if (payout === 'QUARTERLY') {
      const full = p.posts.find((x) => addMonthsClamped(x.quarterEnd + 1, -3) >= today);
      estimate = (full ?? p.posts[0])?.amountPaise ?? p.finalInterestPaise;
    }
    return {
      product: req.product,
      payout,
      rateBps,
      amountPaise: amount,
      tenureMonths: months,
      tenureDays: isRd || req.product === 'TAX_SAVER_FD' ? 0 : days,
      openedOn: today,
      maturityDay,
      principalPaise: p.principalPaise,
      projectedMaturityPaise: p.maturityPaise,
      projectedInterestPaise: p.interestPaise,
      quarterlyPayoutEstimatePaise: estimate,
      taxSaverRemainingThisFyPaise: remaining,
    };
  }

  async quote(customerId: string, req: DepositRequest) {
    const p = await this.plan(customerId, req, this.today());
    return {
      rateBps: p.rateBps,
      openedOn: ymd(p.openedOn),
      maturityDate: ymd(p.maturityDay),
      projectedMaturityPaise: toNum(p.projectedMaturityPaise),
      projectedInterestPaise: toNum(p.projectedInterestPaise),
      quarterlyPayoutEstimatePaise: toNum(p.quarterlyPayoutEstimatePaise),
      taxSaverRemainingThisFyPaise: toNum(p.taxSaverRemainingThisFyPaise),
    };
  }

  // ---------------------------------------------------------------- open (DEPOSIT_OPEN)

  async createOpen(customerId: string, key: string, req: DepositRequest & { fundingAccountId: string }) {
    const plan = await this.plan(customerId, req, this.today());
    const funding = await this.accounts.owned(customerId, req.fundingAccountId); // 404 | ACCOUNT_NOT_ELIGIBLE
    if (funding.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
    if (funding.balancePaise + funding.overdraftLimitPaise - funding.holdPaise < plan.amountPaise) {
      throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this deposit.');
    }
    const payload = {
      product: req.product,
      payout: plan.payout,
      ...(req.product === 'RECURRING' ? { instalmentPaise: req.instalmentPaise } : { amountPaise: req.amountPaise }),
      tenureMonths: req.tenureMonths,
      tenureDays: plan.tenureDays,
      fundingAccountId: req.fundingAccountId,
    };
    return this.actions.create(customerId, 'DEPOSIT_OPEN', null, payload, key);
  }

  private async nextNumber(tx: Tx, product: DepositProduct) {
    const key = product === 'RECURRING' ? 'RD' : 'FD';
    const rows = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO reference_counters (key, value) VALUES (${key}, 1)
      ON CONFLICT (key) DO UPDATE SET value = reference_counters.value + 1
      RETURNING value`;
    return `${product === 'RECURRING' ? '0081' : '0042'}${String(rows[0].value).padStart(6, '0')}`;
  }

  /** Confirm step 4.5–4.6 (TD §4.3): re-validate today (advisory lock held), then open and fund in `tx`. */
  private async executeOpen(tx: Tx, action: ProductAction) {
    const req = action.payload as unknown as DepositRequest & { fundingAccountId: string };
    const today = this.today();
    const plan = await this.plan(action.customerId, req, today, tx);
    const funding = await tx.account.findFirst({ where: { id: req.fundingAccountId, customerId: action.customerId } });
    if (!funding) throw new BankingRuleError('ACCOUNT_NOT_ELIGIBLE', 'Choose one of your bank accounts for this.');
    if (!isBankAccountType(funding.type)) throw new BankingRuleError('ACCOUNT_NOT_ELIGIBLE', 'Choose one of your bank accounts for this.');

    const depositNumber = await this.nextNumber(tx, plan.product);
    const ledgerAccount = await tx.account.create({
      data: { customerId: action.customerId, type: 'DEPOSIT', accountNumber: depositAccountNumber(depositNumber), openedAt: this.clock.now() },
    });
    const isRd = plan.product === 'RECURRING';
    const deposit = await tx.deposit.create({
      data: {
        depositNumber,
        customerId: action.customerId,
        product: plan.product,
        payout: plan.payout,
        ledgerAccountId: ledgerAccount.id,
        linkedAccountId: funding.id,
        rateBps: plan.rateBps,
        principalPaise: plan.principalPaise,
        instalmentPaise: isRd ? plan.amountPaise : null,
        tenureMonths: plan.tenureMonths,
        tenureExtraDays: plan.tenureDays,
        openedOn: storedDate(today),
        maturityDate: storedDate(plan.maturityDay),
        projectedMaturityPaise: plan.projectedMaturityPaise,
        paidInPaise: plan.amountPaise,
      },
    });
    const label = kindLabel(plan.product);
    const description = isRd ? `Recurring deposit ${depositNumber} opened` : `Fixed deposit ${depositNumber} opened`;
    const entry = await this.ledger.post(
      {
        type: JournalType.DEPOSIT_FUNDING,
        description,
        lines: [
          { accountId: funding.id, amountPaise: -plan.amountPaise, narration: isRd ? `RD instalment 1/${plan.tenureMonths} · ${depositNumber}` : description },
          { accountId: ledgerAccount.id, amountPaise: plan.amountPaise, narration: `${label} funded` },
        ],
      },
      tx,
    );
    if (isRd) {
      await tx.rdInstalment.createMany({
        data: Array.from({ length: plan.tenureMonths }, (_, k) => ({
          depositId: deposit.id,
          seq: k + 1,
          dueDate: storedDate(rdDueDay(today, k + 1)),
          amountPaise: plan.amountPaise,
          ...(k === 0 ? { status: 'PAID' as const, paidOn: storedDate(today), lastAttemptOn: storedDate(today), journalEntryId: entry.id } : {}),
        })),
      });
    }
    return this.summary(tx, deposit, today) as unknown as Record<string, unknown>;
  }

  private async afterOpen(action: ProductAction, result: Record<string, unknown>) {
    const r = result as { id: string; depositNumber: string; product: DepositProduct; paidInPaise: number };
    await this.notifications.notify(
      action.customerId,
      'DEPOSIT_OPENED',
      `${kindLabel(r.product)} ${r.depositNumber} opened`,
      `${inr(BigInt(r.paidInPaise))} moved into your ${PRODUCT_NAMES[r.product]}.`,
    );
  }

  /** ADR-0037: written in the confirm tx. */
  private async auditOpen(tx: Tx, action: ProductAction, result: Record<string, unknown>) {
    const r = result as { id: string; product: DepositProduct; paidInPaise: number };
    await this.audit.write(
      {
        customerId: action.customerId,
        actorType: ActorType.CUSTOMER,
        actorId: action.customerId,
        action: 'DEPOSIT_OPENED',
        metadata: { depositId: r.id, actionId: action.id, product: r.product, amountPaise: r.paidInPaise },
      },
      tx,
    );
  }

  // ---------------------------------------------------------------- read

  async owned(customerId: string, id: string, db: Tx | PrismaService = this.prisma) {
    const d = await db.deposit.findFirst({ where: { id, customerId } });
    if (!d) throw new NotFoundException('Deposit not found.');
    return d;
  }

  private async summary(db: Tx | PrismaService, d: Deposit, today: Day, paidCount?: number) {
    const opened = dayFromStored(d.openedOn);
    const maturity = dayFromStored(d.maturityDate);
    const end = d.closedOn ? Math.min(dayFromStored(d.closedOn), maturity) : Math.min(today, maturity);
    let progress: { done: number; total: number; unit: 'months' | 'days' | 'instalments' };
    if (d.product === 'RECURRING') {
      const done = paidCount ?? (await db.rdInstalment.count({ where: { depositId: d.id, status: 'PAID' } }));
      progress = { done, total: d.tenureMonths, unit: 'instalments' };
    } else if (d.tenureMonths > 0 && d.tenureExtraDays === 0) {
      progress = { done: Math.min(monthsHeld(opened, end), d.tenureMonths), total: d.tenureMonths, unit: 'months' };
    } else {
      progress = { done: Math.max(0, end - opened), total: maturity - opened, unit: 'days' };
    }
    return {
      id: d.id,
      depositNumber: d.depositNumber,
      product: d.product,
      productName: PRODUCT_NAMES[d.product],
      payout: d.payout,
      rateBps: d.rateBps,
      principalPaise: toNum(d.principalPaise)!,
      paidInPaise: toNum(d.paidInPaise)!,
      instalmentPaise: toNum(d.instalmentPaise),
      progress,
      openedOn: ymd(opened),
      maturityDate: ymd(maturity),
      projectedMaturityPaise: toNum(d.projectedMaturityPaise)!,
      status: d.status,
    };
  }

  async list(customerId: string) {
    const today = this.today();
    const deposits = await this.prisma.deposit.findMany({ where: { customerId }, orderBy: [{ openedOn: 'desc' }, { depositNumber: 'desc' }] });
    const paid = await this.prisma.rdInstalment.groupBy({
      by: ['depositId'],
      where: { depositId: { in: deposits.map((d) => d.id) }, status: 'PAID' },
      _count: { _all: true },
    });
    const paidBy = new Map(paid.map((p) => [p.depositId, p._count._all]));
    const items = await Promise.all(deposits.map((d) => this.summary(this.prisma, d, today, paidBy.get(d.id) ?? 0)));
    return { summary: this.totals(deposits), items };
  }

  /** Over ACTIVE deposits (also used for /products/summary.deposits). */
  totals(deposits: Deposit[]) {
    const active = deposits.filter((d) => d.status === 'ACTIVE');
    const principal = active.reduce((s, d) => s + d.paidInPaise, 0n);
    const weighted = active.reduce((s, d) => s + d.paidInPaise * BigInt(d.rateBps), 0n);
    const next = active.map((d) => dayFromStored(d.maturityDate)).sort((a, b) => a - b)[0];
    return {
      fixedCount: active.filter((d) => d.product !== 'RECURRING').length,
      recurringCount: active.filter((d) => d.product === 'RECURRING').length,
      principalInvestedPaise: toNum(principal)!,
      maturityValuePaise: toNum(active.reduce((s, d) => s + d.projectedMaturityPaise, 0n))!,
      averageRateBps: principal > 0n ? Number((weighted + principal / 2n) / principal) : 0,
      nextMaturityDate: next === undefined ? null : ymd(next),
      interestEarnedPaise: toNum(active.reduce((s, d) => s + d.interestCreditedPaise + d.interestPaidOutPaise, 0n))!,
    };
  }

  async productsSummary(customerId: string) {
    return this.totals(await this.prisma.deposit.findMany({ where: { customerId } }));
  }

  async detail(customerId: string, id: string) {
    const d = await this.owned(customerId, id);
    const today = this.today();
    const base = await this.summary(this.prisma, d, today);
    const linked = await this.prisma.account.findUniqueOrThrow({ where: { id: d.linkedAccountId } });
    const instalments =
      d.product === 'RECURRING'
        ? (await this.prisma.rdInstalment.findMany({ where: { depositId: d.id }, orderBy: { seq: 'asc' } })).map((i) => ({
            seq: i.seq,
            dueDate: ymd(dayFromStored(i.dueDate)),
            amountPaise: toNum(i.amountPaise)!,
            status: i.status,
          }))
        : null;
    const postings = await this.prisma.ledgerPosting.findMany({
      where: {
        OR: [
          { accountId: d.ledgerAccountId },
          // quarterly payouts go straight to the linked account (TD §4.1)
          { accountId: d.linkedAccountId, journalEntry: { type: 'DEPOSIT_INTEREST', description: { contains: d.depositNumber } } },
        ],
      },
      include: { journalEntry: true },
      orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      ...base,
      linkedAccount: { id: linked.id, accountNumberMasked: maskAccount(linked.accountNumber) },
      accruedInterestPaise: toNum(d.accruedMilliPaise / 1000n)!,
      interestCreditedPaise: toNum(d.interestCreditedPaise)!,
      interestPaidOutPaise: toNum(d.interestPaidOutPaise)!,
      prematureAllowed: d.product !== 'TAX_SAVER_FD' && d.status === 'ACTIVE' && today < dayFromStored(d.maturityDate),
      lockedUntil: d.product === 'TAX_SAVER_FD' ? ymd(dayFromStored(d.maturityDate)) : null,
      closedOn: d.closedOn ? ymd(dayFromStored(d.closedOn)) : null,
      closingPayoutPaise: toNum(d.closingPayoutPaise),
      instalments,
      transactions: postings.map((p) => ({
        id: p.id,
        date: p.valueDate,
        description: p.journalEntry.description,
        narration: p.narration,
        reference: p.journalEntry.reference,
        status: 'SUCCESS',
        amountPaise: toNum(p.amountPaise)!,
        balanceAfterPaise: p.accountId === d.ledgerAccountId ? toNum(p.balanceAfterPaise) : null,
        category: p.journalEntry.category,
      })),
    };
  }

  // ---------------------------------------------------------------- premature (DEPOSIT_PREMATURE)

  private assertPrematureAllowed(d: Deposit, today: Day) {
    if (d.product === 'TAX_SAVER_FD') {
      throw new BankingRuleError('PREMATURE_NOT_ALLOWED', 'A Tax Saver FD can’t be closed before its 5-year lock-in ends.');
    }
    if (d.status !== 'ACTIVE') throw new BankingRuleError('INVALID_STATE', 'This deposit is already closed.');
    if (today >= dayFromStored(d.maturityDate)) {
      throw new BankingRuleError('INVALID_STATE', 'This deposit has reached maturity and will be paid out automatically.');
    }
  }

  /** TD §7 premature payout, from the actual funding postings, as of `today`. */
  private async computePremature(db: Tx | PrismaService, d: Deposit, today: Day) {
    const opened = dayFromStored(d.openedOn);
    const appliedRateBps = prematureRateBps(d.product, opened, today);
    const funding = await db.ledgerPosting.findMany({
      where: { accountId: d.ledgerAccountId, journalEntry: { type: 'DEPOSIT_FUNDING' } },
      select: { valueDate: true, amountPaise: true },
    });
    const events = funding.map((p) => ({ day: dayFromIstInstant(p.valueDate), amountPaise: p.amountPaise }));
    const recomputed =
      appliedRateBps === 0
        ? 0n
        : projectDeposit({ product: d.product, payout: d.payout, amountPaise: 0n, openedOn: opened, maturityDay: today, rateBps: appliedRateBps, events }).interestPaise;
    const account = await db.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
    const s = prematureSettlement({
      balancePaise: account.balancePaise,
      creditedPaise: d.interestCreditedPaise,
      paidOutPaise: d.interestPaidOutPaise,
      recomputedPaise: recomputed,
    });
    return { daysHeld: today - opened, appliedRateBps, recomputed, balance: account.balancePaise, ...s };
  }

  async prematureQuote(customerId: string, id: string) {
    const d = await this.owned(customerId, id);
    const today = this.today();
    this.assertPrematureAllowed(d, today);
    const q = await this.computePremature(this.prisma, d, today);
    return {
      asOf: ymd(today),
      daysHeld: q.daysHeld,
      appliedRateBps: q.appliedRateBps,
      recomputedInterestPaise: toNum(q.recomputed)!,
      interestAlreadyCreditedPaise: toNum(d.interestCreditedPaise)!,
      interestAlreadyPaidOutPaise: toNum(d.interestPaidOutPaise)!,
      payoutPaise: toNum(q.payoutPaise)!,
    };
  }

  async createPremature(customerId: string, id: string, key: string) {
    const d = await this.owned(customerId, id);
    this.assertPrematureAllowed(d, this.today());
    return this.actions.create(customerId, 'DEPOSIT_PREMATURE', d.id, {}, key);
  }

  /** Locks the deposit, re-checks ACTIVE and today < maturityDate, recomputes and pays out (TD §5.5, §7). */
  private async executePremature(tx: Tx, action: ProductAction, _body: ConfirmBody) {
    await tx.$queryRaw`SELECT id FROM deposits WHERE id = ${action.targetId} FOR UPDATE`;
    const d = await this.owned(action.customerId, action.targetId!, tx);
    const today = this.today();
    this.assertPrematureAllowed(d, today);
    const q = await this.computePremature(tx, d, today);
    const interestAcct = await this.bootstrap.systemAccountId(SYSTEM.INTEREST);
    const label = `${kindLabel(d.product)} ${d.depositNumber} closed early`;
    const lines = [];
    if (q.adjustmentPaise > 0n) {
      lines.push({ accountId: interestAcct, amountPaise: -q.adjustmentPaise, narration: `Deposit interest · ${d.depositNumber}` });
      lines.push({ accountId: d.ledgerAccountId, amountPaise: q.adjustmentPaise, narration: 'Interest recalculated' });
    } else if (q.adjustmentPaise < 0n) {
      lines.push({ accountId: d.ledgerAccountId, amountPaise: q.adjustmentPaise, narration: 'Interest recovered (early closure)' });
      lines.push({ accountId: interestAcct, amountPaise: -q.adjustmentPaise, narration: `Deposit interest recovered · ${d.depositNumber}` });
    }
    if (q.payoutPaise > 0n) {
      lines.push({ accountId: d.ledgerAccountId, amountPaise: -q.payoutPaise, narration: label });
      lines.push({ accountId: d.linkedAccountId, amountPaise: q.payoutPaise, narration: label });
    }
    if (lines.length) await this.ledger.post({ type: JournalType.DEPOSIT_PREMATURE, description: label, lines }, tx);
    await tx.rdInstalment.updateMany({ where: { depositId: d.id, status: { in: ['SCHEDULED', 'OVERDUE'] } }, data: { status: 'FORFEITED' } });
    await tx.deposit.update({
      where: { id: d.id },
      data: {
        status: 'CLOSED_PREMATURE',
        closedOn: storedDate(today),
        closingPayoutPaise: q.payoutPaise,
        accruedMilliPaise: 0n,
        // N7: the adjustment (credit or recovery) is reflected in the credited figure, never below 0.
        interestCreditedPaise: d.interestCreditedPaise + q.adjustmentPaise < 0n ? 0n : d.interestCreditedPaise + q.adjustmentPaise,
      },
    });
    await tx.account.update({ where: { id: d.ledgerAccountId }, data: { status: 'CLOSED' } });
    const linked = await tx.account.findUniqueOrThrow({ where: { id: d.linkedAccountId } });
    return { depositId: d.id, payoutPaise: toNum(q.payoutPaise)!, creditedToAccountMasked: maskAccount(linked.accountNumber) };
  }

  private async afterPremature(action: ProductAction, result: Record<string, unknown>) {
    const r = result as { depositId: string; payoutPaise: number; creditedToAccountMasked: string };
    const d = await this.prisma.deposit.findUniqueOrThrow({ where: { id: r.depositId } });
    await this.notifications.notify(
      action.customerId,
      'DEPOSIT_CLOSED_EARLY',
      `${kindLabel(d.product)} ${d.depositNumber} closed early: ${inr(BigInt(r.payoutPaise))} credited`,
      `${inr(BigInt(r.payoutPaise))} was credited to ${r.creditedToAccountMasked}.`,
    );
  }

  /** ADR-0037: written in the confirm tx. */
  private async auditPremature(tx: Tx, action: ProductAction, result: Record<string, unknown>) {
    const r = result as { depositId: string; payoutPaise: number };
    const d = await tx.deposit.findUniqueOrThrow({ where: { id: r.depositId } });
    await this.audit.write(
      {
        customerId: action.customerId,
        actorType: ActorType.CUSTOMER,
        actorId: action.customerId,
        action: 'DEPOSIT_PREMATURE_WITHDRAWN',
        metadata: { depositId: d.id, actionId: action.id, payoutPaise: r.payoutPaise, interestCreditedPaise: toNum(d.interestCreditedPaise), interestPaidOutPaise: toNum(d.interestPaidOutPaise), from: 'ACTIVE', to: 'CLOSED_PREMATURE' },
      },
      tx,
    );
  }
}
