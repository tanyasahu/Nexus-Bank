import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, CustomerStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { BANK_ACCOUNT_TYPES } from '../../banking/common/account-types';
import { BankingRuleError } from '../../banking/common/rule-error';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AdminContext, adminAudit, permissionDenied } from '../admin-rbac/admin-identity';
import { AuditService } from '../audit/audit.service';
import { CloseBlocker, CloseFacts, closeBlockers, customerStatusMachine } from './customer-status.machine';

type Tx = Prisma.TransactionClient;

export interface ClosedSummary {
  accountsClosed: number;
  cardsBlocked: number;
  schedulesCancelled: number;
}

export interface StatusChangeResult {
  customerId: string;
  from: CustomerStatus;
  to: CustomerStatus;
  closed?: ClosedSummary;
}

/** Ledger account types that belong to the customer's money (bank + credit card); deposits are exempt. */
const OWN_MONEY_TYPES = [...BANK_ACCOUNT_TYPES, 'CREDIT_CARD' as const];

export const RESTRICTED_MESSAGE = "This isn't available while your account has a restriction. Please contact NEXUS support.";

/**
 * Customer status management (ADR-0029, TD §3.1, §6.1).
 *
 * Lives in customer-identity/ but is provided by BankingModule, because the
 * guards below are called from Modules 02 and 03 and it needs Module 02's
 * clock and notifications. That keeps the dependency one-way (no cycle).
 */
@Injectable()
export class CustomerStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
  ) {}

  // ------------------------------------------------------------------ guards

  private async statusOf(customerId: string, tx?: Tx): Promise<CustomerStatus> {
    const c = await (tx ?? this.prisma).customer.findUnique({ where: { id: customerId }, select: { status: true } });
    if (!c) throw new NotFoundException('Customer not found.');
    return c.status;
  }

  /** Product opening, applications: only a fully active customer. */
  async assertActive(customerId: string, tx?: Tx): Promise<void> {
    const s = await this.statusOf(customerId, tx);
    if (s === 'CLOSED') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
    if (s !== 'ACTIVE') throw new BankingRuleError('CUSTOMER_RESTRICTED', RESTRICTED_MESSAGE);
  }

  /** Anything that takes money out. */
  async assertCanDebit(customerId: string, tx?: Tx): Promise<void> {
    const s = await this.statusOf(customerId, tx);
    if (s === 'DEBIT_FROZEN') throw new BankingRuleError('DEBIT_FROZEN', 'Payments from your account are on hold. Please contact NEXUS support.');
    if (s === 'TOTAL_FROZEN') throw new BankingRuleError('ACCOUNT_FROZEN', 'Your account is frozen. Please contact NEXUS support.');
    if (s === 'CLOSED') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
  }

  /** Anything that puts money in. */
  async assertCanCredit(customerId: string, tx?: Tx): Promise<void> {
    const s = await this.statusOf(customerId, tx);
    if (s === 'TOTAL_FROZEN') throw new BankingRuleError('ACCOUNT_FROZEN', 'Your account is frozen. Please contact NEXUS support.');
    if (s === 'CLOSED') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
  }

  // ------------------------------------------------------------------ close facts

  async closeBlockersFor(customerId: string, tx?: Tx): Promise<CloseBlocker[]> {
    return closeBlockers(await this.loadFacts(tx ?? this.prisma, customerId));
  }

  private async loadFacts(db: Tx | PrismaService, customerId: string): Promise<CloseFacts> {
    const [accounts, activeLoans, activeDeposits, paymentsInFlight, openApplications] = await Promise.all([
      db.account.findMany({ where: { customerId, type: { in: [...OWN_MONEY_TYPES] } }, select: { balancePaise: true, holdPaise: true } }),
      db.loan.count({ where: { customerId, status: 'ACTIVE' } }),
      db.deposit.count({ where: { customerId, status: 'ACTIVE' } }),
      db.payment.count({ where: { customerId, status: { in: ['PROCESSING', 'AWAITING_OTP'] } } }),
      db.application.count({ where: { customerId, status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
    ]);
    return { accounts, activeLoans, activeDeposits, paymentsInFlight, openApplications };
  }

  // ------------------------------------------------------------------ change

  /**
   * TD §5.2 / §4.3. Check order: permission (before any lock), 404,
   * CUSTOMER_NOT_ACTIVATED, INVALID_TRANSITION, CLOSE_BLOCKED, then write.
   * Everything, including the audit rows, is one transaction (ADR-0037); a
   * refused change rolls back and writes nothing.
   */
  async change(admin: AdminContext, customerId: string, toStatus: CustomerStatus, reason: string): Promise<StatusChangeResult> {
    const needed = toStatus === 'CLOSED' ? 'customers.close' : 'customers.status';
    if (!admin.permissions.includes(needed)) throw permissionDenied();

    const now = this.clock.now();
    return this.prisma.$transaction(
      async (tx) => {
        // ADR-0025 §7 per-customer lock, then the customer row, then its accounts in id order (TD §6.2).
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m03:${customerId}`}))`;
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM accounts WHERE "customerId" = ${customerId} ORDER BY id FOR UPDATE`;
        const c = await tx.customer.findUnique({ where: { id: customerId } });
        if (!c) throw new NotFoundException('Customer not found.');
        if (!c.activated) throw new BankingRuleError('CUSTOMER_NOT_ACTIVATED', "This customer isn't activated yet, so their status can't be changed.");
        const from = c.status;
        if (!customerStatusMachine.canTransition(from, toStatus)) {
          throw new BankingRuleError('INVALID_TRANSITION', `A customer can't move from ${from} to ${toStatus}.`, { from, to: toStatus });
        }
        let closed: ClosedSummary | undefined;
        if (toStatus === 'CLOSED') {
          const blockers = closeBlockers(await this.loadFacts(tx, customerId));
          if (blockers.length) throw new BankingRuleError('CLOSE_BLOCKED', "This customer can't be closed yet.", { blockers });
          closed = await this.closeEffects(tx, admin, customerId, now);
        }
        await tx.customer.update({
          where: { id: customerId },
          data: { status: toStatus, statusReason: reason, statusChangedAt: now, statusChangedById: admin.id },
        });
        await this.audit.write(adminAudit(admin, { customerId, action: 'CUSTOMER_STATUS_CHANGED', reason, metadata: { from, to: toStatus } }), tx);
        if (toStatus !== 'CLOSED') {
          if (from === 'ACTIVE') {
            await this.notifications.notify(customerId, 'ACCOUNT_RESTRICTED', 'Your account has a restriction', 'Some actions are on hold. Please contact NEXUS support.', tx);
          } else if (toStatus === 'ACTIVE') {
            await this.notifications.notify(customerId, 'ACCOUNT_RESTORED', 'Your account restriction was lifted', 'Everything is back to normal.', tx);
          }
        }
        return { customerId, from, to: toStatus, ...(closed ? { closed } : {}) } as StatusChangeResult;
      },
      { timeout: 30_000 },
    );
  }

  /** TD §3.1 "Close effects" 1-3 (4 and 5 are written by the caller). */
  private async closeEffects(tx: Tx, admin: AdminContext, customerId: string, now: Date): Promise<ClosedSummary> {
    const accounts = await tx.account.findMany({ where: { customerId, type: { in: [...OWN_MONEY_TYPES] }, status: 'ACTIVE' }, select: { id: true } });
    for (const a of accounts) {
      await tx.account.update({ where: { id: a.id }, data: { status: 'CLOSED' } });
      await this.audit.write(
        { customerId, actorType: ActorType.SYSTEM, action: 'ACCOUNT_CLOSED', metadata: { accountId: a.id, cause: 'CUSTOMER_CLOSED', adminId: admin.id } },
        tx,
      );
    }
    const cards = await tx.card.findMany({ where: { customerId, status: { in: ['ACTIVE', 'LOCKED'] } }, select: { id: true, panLast4: true } });
    for (const c of cards) {
      await tx.card.update({ where: { id: c.id }, data: { status: 'BLOCKED', blockReason: 'DAMAGED', blockedAt: now, activeDebitForAccountId: null } });
      await this.audit.write(
        {
          customerId,
          actorType: ActorType.SYSTEM,
          action: 'CARD_BLOCKED',
          metadata: { cardId: c.id, panLast4: c.panLast4, cause: 'CUSTOMER_CLOSED', blockReason: 'DAMAGED', adminId: admin.id },
        },
        tx,
      );
    }
    const schedules = await tx.scheduledTransfer.findMany({ where: { customerId, status: { in: ['ACTIVE', 'PAUSED'] } }, select: { id: true } });
    for (const s of schedules) {
      await tx.scheduledTransfer.update({ where: { id: s.id }, data: { status: 'CANCELLED' } });
      await this.audit.write(
        { customerId, actorType: ActorType.SYSTEM, action: 'SCHEDULED_TRANSFER_CANCELLED', metadata: { scheduleId: s.id, cause: 'CUSTOMER_CLOSED', adminId: admin.id } },
        tx,
      );
    }
    return { accountsClosed: accounts.length, cardsBlocked: cards.length, schedulesCancelled: schedules.length };
  }
}
