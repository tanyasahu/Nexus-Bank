import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Account, AccountType, ActorType, JournalType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { SYSTEM, BankingBootstrapService } from '../bootstrap/banking-bootstrap.service';
import { bankAccountTypeFilter, isBankAccountType } from '../common/account-types';
import { quarterEndOnOrAfter } from '../common/banking-rules';
import {
  maskAccount,
  newAccountNumber,
  newCustomerNumber,
  rupeesToPaise,
  toNum,
} from '../common/money';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { BankingRuleError } from '../common/rule-error';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

const SAVINGS_RATE_BPS = 350;
const CURRENT_OVERDRAFT = rupeesToPaise(2_00_000);
const MAX_OPEN_ACCOUNTS = 5; // derived default — flagged for owner review
const OPENING_TARGET = rupeesToPaise(1_00_000); // ADR-0011
const DAY = 24 * 60 * 60 * 1000;

// Back-dated sample history so a new dashboard isn't empty (ADR-0011).
// Positive = money in. Final balance after opening credit + samples is exactly ₹1,00,000.
const SAMPLES: Array<{ daysAgo: number; rupees: number; description: string; narration: string; category: string | null; counter: string }> = [
  { daysAgo: 45, rupees: 45_000, description: 'Salary · Sandbox Employer Pvt Ltd', narration: 'NEFT credit', category: null, counter: SYSTEM.FUNDING },
  { daysAgo: 40, rupees: -2_846, description: 'BigBasket', narration: 'UPI · bigbasket@icici', category: 'Food & groceries', counter: SYSTEM.EXTERNAL },
  { daysAgo: 30, rupees: -2_140, description: 'Electricity bill · BESCOM', narration: 'BillPay', category: 'Bills', counter: SYSTEM.BILLERS },
  { daysAgo: 20, rupees: -3_499, description: 'Amazon', narration: 'UPI · amazon@apl', category: 'Shopping', counter: SYSTEM.EXTERNAL },
  { daysAgo: 15, rupees: 45_000, description: 'Salary · Sandbox Employer Pvt Ltd', narration: 'NEFT credit', category: null, counter: SYSTEM.FUNDING },
  { daysAgo: 10, rupees: -25_000, description: 'Rent · Sandbox Landlord', narration: 'IMPS · to XXXX 1180', category: 'Rent & home', counter: SYSTEM.EXTERNAL },
  { daysAgo: 5, rupees: -640, description: 'Swiggy', narration: 'UPI · swiggy@axisbank', category: 'Food & groceries', counter: SYSTEM.EXTERNAL },
  { daysAgo: 2, rupees: -1_850, description: 'IRCTC', narration: 'UPI · irctc@sbi', category: 'Travel', counter: SYSTEM.EXTERNAL },
];

export type ActivityFilter = 'all' | 'credit' | 'debit' | 'reversed';

/** Emitted after commit whenever a bank account is opened (cards-loans-deposits TD §9.2 item 7). */
export const ACCOUNT_OPENED = 'account.opened';
export interface AccountOpenedEvent {
  accountId: string;
  customerId: string;
  type: AccountType;
}

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly clock: SandboxClock,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly customerStatus: CustomerStatusService,
  ) {}

  /**
   * Module 03's debit-card issuer listens for this. Awaited so the starting
   * state is deterministic, but a failing listener never undoes the opening
   * (Module 03 self-heals missing debit cards on GET /cards).
   */
  private async emitOpened(e: AccountOpenedEvent) {
    await this.events
      .emitAsync(ACCOUNT_OPENED, e)
      .catch((err) => this.logger.error(`${ACCOUNT_OPENED} listener failed for account ${e.accountId}`, err));
  }

  // ---------------------------------------------------------------- opening

  /**
   * Opens the customer's initial savings account on activation (ADR-0011).
   * Idempotent and race-safe: an advisory lock per customer serializes the
   * activation event and the self-heal path in `ensureInitialAccount`.
   */
  async openInitial(customerId: string) {
    // Two customers with the same name activating concurrently both pick the
    // same free UPI id (lookup-then-insert under different per-customer
    // locks); the loser hits a unique-constraint error. Retry picks the next id.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.openInitialOnce(customerId);
      } catch (e) {
        const unique = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!unique || attempt >= 5) throw e;
      }
    }
  }

  private async openInitialOnce(customerId: string) {
    const opened = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${customerId}))`;
        if ((await tx.account.count({ where: { customerId } })) > 0) return null;

        const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
        await this.assignIdentity(tx, customer.id, customer.firstName, customer.lastName);

        const account = await tx.account.create({
          data: {
            customerId,
            accountNumber: newAccountNumber(),
            type: 'SAVINGS',
            isPrimary: true,
            interestRateBps: SAVINGS_RATE_BPS,
            openedAt: new Date(this.clock.now().getTime() - 60 * DAY),
            lastAccruedOn: this.clock.now(),
          },
        });
        await this.seedHistory(tx, account.id);
        await this.notifications.notify(
          customerId,
          'ACCOUNT_OPENED',
          'Your savings account is open',
          `Savings account ${maskAccount(account.accountNumber)} is ready with a ₹1,00,000 sandbox balance.`,
          tx,
        );
        return account;
      },
      { timeout: 30_000 },
    );
    if (opened) {
      await this.audit.write({
        customerId,
        actorType: ActorType.SYSTEM,
        action: 'ACCOUNT_OPENED',
        metadata: { accountId: opened.id, type: 'SAVINGS', initial: true },
      });
      await this.emitOpened({ accountId: opened.id, customerId, type: opened.type });
    }
    return opened;
  }

  /** Self-heal: if the activation event was missed, open the account on first access. */
  async ensureInitialAccount(customerId: string) {
    if ((await this.prisma.account.count({ where: { customerId } })) === 0) {
      this.logger.warn(`No account for activated customer ${customerId}; opening now (self-heal).`);
      await this.openInitial(customerId);
    }
  }

  private async assignIdentity(tx: Prisma.TransactionClient, customerId: string, first: string, last: string) {
    const rms = await tx.relationshipManager.findMany({ orderBy: { id: 'asc' } });
    const assigned = await tx.customer.count({ where: { rmId: { not: null } } });
    const base = `${first}${last}`.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'customer';
    let upiId = `${base}@nxbk`;
    // Module 08: a UPI handle or a simulated merchant's handle is taken too.
    const taken = async (h: string) =>
      !!(await tx.customer.findUnique({ where: { upiId: h } })) ||
      !!(await tx.upiHandle.findUnique({ where: { handle: h } })) ||
      !!(await tx.upiMerchant.findUnique({ where: { handle: h } }));
    for (let n = 2; await taken(upiId); n++) upiId = `${base}${n}@nxbk`;
    let customerNumber = newCustomerNumber();
    while (await tx.customer.findUnique({ where: { customerNumber } })) customerNumber = newCustomerNumber();
    await tx.customer.update({
      where: { id: customerId },
      data: { customerNumber, upiId, rmId: rms.length ? rms[assigned % rms.length].id : null },
    });
  }

  private async seedHistory(tx: Prisma.TransactionClient, accountId: string) {
    const now = this.clock.now().getTime();
    const net = SAMPLES.reduce((sum, s) => sum + rupeesToPaise(s.rupees), 0n);
    const funding = await this.bootstrap.systemAccountId(SYSTEM.FUNDING);
    await this.ledger.post(
      {
        type: JournalType.OPENING,
        description: 'Sandbox opening balance',
        valueDate: new Date(now - 58 * DAY),
        lines: [
          { accountId: funding, amountPaise: -(OPENING_TARGET - net), narration: 'Sandbox funding' },
          { accountId, amountPaise: OPENING_TARGET - net, narration: 'Account opening credit' },
        ],
      },
      tx,
    );
    for (const s of SAMPLES) {
      const amount = rupeesToPaise(s.rupees);
      const counter = await this.bootstrap.systemAccountId(s.counter);
      await this.ledger.post(
        {
          type: JournalType.SAMPLE,
          description: s.description,
          category: s.category,
          valueDate: new Date(now - s.daysAgo * DAY),
          lines: [
            { accountId, amountPaise: amount, narration: s.narration },
            { accountId: counter, amountPaise: -amount, narration: s.description },
          ],
        },
        tx,
      );
    }
  }

  /** Extra savings/current/salary account, instant, ₹0 (ADR-0016 §3). */
  async openExtra(customerId: string, type: AccountType) {
    if (!isBankAccountType(type)) {
      throw new BankingRuleError('ACCOUNT_TYPE_NOT_AVAILABLE', 'This account type can’t be opened online.');
    }
    await this.customerStatus.assertActive(customerId);
    await this.ensureInitialAccount(customerId);
    // Count + create under the same per-customer advisory lock as openInitial,
    // so concurrent requests can't both pass the 5-account check. Only ACTIVE
    // bank accounts count — not card or deposit ledger accounts (TD §9.2 item 1).
    const account = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${customerId}))`;
      const open = await tx.account.count({ where: { customerId, status: 'ACTIVE', type: bankAccountTypeFilter() } });
      if (open >= MAX_OPEN_ACCOUNTS) {
        throw new BankingRuleError('ACCOUNT_LIMIT_REACHED', `You can have up to ${MAX_OPEN_ACCOUNTS} accounts.`);
      }
      return tx.account.create({
        data: {
          customerId,
          accountNumber: newAccountNumber(),
          type,
          // Salary is a savings variant: same 3.50% (business-requirements §2.9).
          interestRateBps: type === 'CURRENT' ? 0 : SAVINGS_RATE_BPS,
          overdraftLimitPaise: type === 'CURRENT' ? CURRENT_OVERDRAFT : 0n,
          openedAt: this.clock.now(),
          lastAccruedOn: this.clock.now(),
        },
      });
    });
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'ACCOUNT_OPENED',
      metadata: { accountId: account.id, type },
    });
    await this.notifications.notify(
      customerId,
      'ACCOUNT_OPENED',
      `Your ${type.toLowerCase()} account is open`,
      `Account ${maskAccount(account.accountNumber)} is ready. Add money by transferring from your other account.`,
    );
    await this.emitOpened({ accountId: account.id, customerId, type: account.type });
    return this.summary(account);
  }

  // ---------------------------------------------------------------- reading

  summary(a: Account) {
    return {
      id: a.id,
      accountNumberMasked: maskAccount(a.accountNumber),
      type: a.type,
      nickname: null, // contract field (technical-design §4); no account nicknames in Phase 1 yet
      status: a.status,
      isPrimary: a.isPrimary,
      balancePaise: toNum(a.balancePaise)!,
      availablePaise: toNum(a.balancePaise + a.overdraftLimitPaise - a.holdPaise)!,
      overdraftLimitPaise: toNum(a.overdraftLimitPaise)!,
      holdPaise: toNum(a.holdPaise)!,
      interestRateBps: a.interestRateBps,
      ifsc: a.ifsc,
    };
  }

  async list(customerId: string) {
    await this.ensureInitialAccount(customerId);
    const accounts = await this.prisma.account.findMany({
      where: { customerId, type: bankAccountTypeFilter() },
      orderBy: [{ isPrimary: 'desc' }, { openedAt: 'asc' }],
    });
    return accounts.map((a) => this.summary(a));
  }

  /**
   * The customer's BANK account (TD §1, §9.2 item 1). Unknown or someone
   * else's → 404 (one answer, so ids can't be probed); the customer's own
   * CREDIT_CARD or DEPOSIT ledger account → 422 ACCOUNT_NOT_ELIGIBLE.
   */
  async owned(customerId: string, accountId: string) {
    const a = await this.ownedAnyType(customerId, accountId);
    if (!isBankAccountType(a.type)) {
      throw new BankingRuleError('ACCOUNT_NOT_ELIGIBLE', 'Choose one of your bank accounts for this.');
    }
    return a;
  }

  /**
   * Any account the customer owns, of any type; 404 otherwise. Module-internal
   * only (Module 03 resolving a card's or deposit's ledger account) — customer
   * routes that mean "bank account" use `owned()`.
   */
  async ownedAnyType(customerId: string, accountId: string) {
    const a = await this.prisma.account.findFirst({ where: { id: accountId, customerId } });
    if (!a) throw new NotFoundException('Account not found.');
    return a;
  }

  async details(customerId: string, accountId: string) {
    const a = await this.owned(customerId, accountId);
    const now = this.clock.now();
    const fyStartYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    const interest = await this.prisma.ledgerPosting.aggregate({
      _sum: { amountPaise: true },
      where: {
        accountId,
        valueDate: { gte: new Date(Date.UTC(fyStartYear, 3, 1)) },
        journalEntry: { type: 'INTEREST' },
      },
    });
    const kyc = await this.prisma.kycSubmission.findFirst({
      where: { customerId, status: 'APPROVED' },
      orderBy: { createdAt: 'desc' },
    });
    const nominee = (kyc?.nominee as { name?: string } | null)?.name || null;
    return {
      ...this.summary(a),
      accountNumber: a.accountNumber,
      branch: a.branch,
      openedAt: a.openedAt,
      interestEarnedFyPaise: toNum(interest._sum.amountPaise ?? 0n)!,
      nextInterestCreditOn: a.interestRateBps > 0 ? quarterEndOnOrAfter(now) : null,
      nominee,
    };
  }

  /**
   * Activity = ledger postings (SUCCESS / PROCESSING / REVERSED) plus failed
   * payments, which moved no money but must still appear ("didn't go").
   * Merged in memory over at most the newest 1,000 rows in range — fine for a
   * sandbox; a production build would page in SQL.
   */
  async activity(
    customerId: string,
    accountIds: string[],
    opts: { from?: Date; to?: Date; type?: ActivityFilter; q?: string; page?: number; pageSize?: number },
  ) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
    const range = { gte: opts.from, lte: opts.to };
    const type = opts.type ?? 'all';

    const postings = await this.prisma.ledgerPosting.findMany({
      where: {
        accountId: { in: accountIds },
        valueDate: range,
        ...(type === 'credit' ? { amountPaise: { gt: 0 } } : {}),
        ...(type === 'debit' ? { amountPaise: { lt: 0 } } : {}),
        ...(type === 'reversed' ? { journalEntry: { type: 'REVERSAL' } } : {}),
        ...(opts.q ? { journalEntry: { description: { contains: opts.q, mode: 'insensitive' } } } : {}),
      },
      include: { journalEntry: true },
      orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    const payments = await this.prisma.payment.findMany({
      where: { journalEntryId: { in: postings.map((p) => p.journalEntryId) } },
      select: { journalEntryId: true, status: true },
    });
    const processing = new Set(payments.filter((p) => p.status === 'PROCESSING').map((p) => p.journalEntryId));

    const failed =
      type === 'all' || type === 'debit'
        ? await this.prisma.payment.findMany({
            where: {
              customerId,
              fromAccountId: { in: accountIds },
              status: 'FAILED',
              createdAt: range,
              ...(opts.q ? { payeeName: { contains: opts.q, mode: 'insensitive' as const } } : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: 1000,
          })
        : [];

    const items = [
      ...postings.map((p) => ({
        id: p.id,
        date: p.valueDate,
        description: p.journalEntry.description,
        narration: p.narration,
        reference: p.journalEntry.reference,
        status: p.journalEntry.type === 'REVERSAL' ? 'REVERSED' : processing.has(p.journalEntryId) ? 'PROCESSING' : 'SUCCESS',
        amountPaise: toNum(p.amountPaise)!,
        balanceAfterPaise: toNum(p.balanceAfterPaise),
        category: p.journalEntry.category,
        accountId: p.accountId,
      })),
      ...failed.map((f) => ({
        id: f.id,
        date: f.createdAt,
        description: f.payeeName,
        narration: `${f.mode} · didn’t go — not taken`,
        reference: f.reference,
        status: 'FAILED',
        amountPaise: -toNum(f.amountPaise)!,
        balanceAfterPaise: null,
        category: f.category,
        accountId: f.fromAccountId,
      })),
    ].sort((a, b) => b.date.getTime() - a.date.getTime());

    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
  }

  async balanceHistory(customerId: string, accountId: string, months: number) {
    const a = await this.owned(customerId, accountId);
    const now = this.clock.now();
    const start = new Date(now.getTime() - months * 30 * DAY);
    const before = await this.prisma.ledgerPosting.findFirst({
      where: { accountId, valueDate: { lt: start } },
      orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }],
    });
    const inRange = await this.prisma.ledgerPosting.findMany({
      where: { accountId, valueDate: { gte: start } },
      orderBy: [{ valueDate: 'asc' }, { createdAt: 'asc' }],
    });
    let balance = before?.balanceAfterPaise ?? 0n;
    const byDay = new Map<string, bigint>();
    for (const p of inRange) {
      balance = p.balanceAfterPaise;
      byDay.set(p.valueDate.toISOString().slice(0, 10), balance);
    }
    // One point per week + today, carrying the last known balance forward.
    const points: { date: string; balancePaise: number }[] = [];
    let carry = before?.balanceAfterPaise ?? 0n;
    for (let t = start.getTime(); t <= now.getTime(); t += DAY) {
      const day = new Date(t).toISOString().slice(0, 10);
      if (byDay.has(day)) carry = byDay.get(day)!;
      const isWeekly = Math.round((t - start.getTime()) / DAY) % 7 === 0;
      if (isWeekly) points.push({ date: day, balancePaise: toNum(carry)! });
    }
    points.push({ date: now.toISOString().slice(0, 10), balancePaise: toNum(a.balancePaise)! });
    return { points };
  }
}
