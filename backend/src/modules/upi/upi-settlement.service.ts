import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ActorType, JournalType, Payment } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../customer-identity/audit/audit.service';
import { Registry, SCHEDULED_JOBS, ScheduledJob } from '../banking/common/registries';
import { LedgerService } from '../banking/ledger/ledger.service';
import { NotificationsService } from '../banking/notifications/notifications.service';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { CollectService } from './collect.service';
import { UpiPaymentsService } from './upi-payments.service';
import { UPI } from './upi.config';

const rupees = (paise: bigint) => `₹${(Number(paise) / 100).toLocaleString('en-IN')}`;

/**
 * Scheduler jobs (TD §3, upi-flow.md §2), registered in the existing
 * SchedulerService (30 s tick) through the SCHEDULED_JOBS registry:
 * upi.settle (PROCESSING → SUCCESS | REVERSED after 1 min), upi.expirePins,
 * upi.expireCollects. Each takes an optional `asOf` so tests needn't move the
 * shared sandbox clock.
 */
@Injectable()
export class UpiSettlementService implements OnModuleInit {
  private readonly logger = new Logger(UpiSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
    private readonly upiPayments: UpiPaymentsService,
    private readonly collect: CollectService,
    @Inject(SCHEDULED_JOBS) private readonly jobs: Registry<ScheduledJob>,
  ) {}

  onModuleInit() {
    const job = (name: string, run: () => Promise<unknown>): ScheduledJob => ({ name, slot: 'BEFORE_TRANSFERS', run });
    this.jobs.register(job('upi.settle', () => this.settle()));
    this.jobs.register(job('upi.expirePins', () => this.expirePins()));
    this.jobs.register(job('upi.expireCollects', () => this.expireCollects()));
  }

  /** PROCESSING UPI payments whose simulated delay (measured from posting) has passed. */
  async settle(asOf: Date = this.clock.now()) {
    const processing = await this.prisma.payment.findMany({ where: { kind: 'UPI', status: 'PROCESSING', simOutcome: { not: null } } });
    const entries = await this.prisma.journalEntry.findMany({
      where: { id: { in: processing.map((p) => p.journalEntryId!).filter(Boolean) } },
      select: { id: true, valueDate: true },
    });
    const postedAt = new Map(entries.map((e) => [e.id, e.valueDate.getTime()]));
    let done = 0;
    for (const p of processing) {
      const at = p.journalEntryId ? postedAt.get(p.journalEntryId) : undefined;
      if (at === undefined || at + UPI.settleDelayMs > asOf.getTime()) continue;
      try {
        if (p.simOutcome === 'PENDING_REVERSE') {
          if (await this.reverse(p.id)) done++;
        } else if (await this.complete(p)) {
          done++;
        }
      } catch (e) {
        // e.g. the payee already spent the money: stays PROCESSING, retried next tick.
        this.logger.error(`UPI settlement of payment ${p.id} failed`, e as Error);
      }
    }
    return done;
  }

  /** PROCESSING (PENDING_SUCCESS) → SUCCESS, audited in the same transaction. */
  private async complete(p: Payment) {
    const moved = await this.prisma.$transaction(async (tx) => {
      const r = await tx.payment.updateMany({
        where: { id: p.id, status: 'PROCESSING', simOutcome: 'PENDING_SUCCESS' },
        data: { status: 'SUCCESS', completedAt: this.clock.now() },
      });
      if (r.count) {
        await this.audit.write(
          {
            customerId: p.customerId,
            actorType: ActorType.SYSTEM,
            action: 'UPI_PAYMENT_SETTLED',
            metadata: { paymentId: p.id, from: 'PROCESSING', to: 'SUCCESS', amountPaise: p.amountPaise.toString(), upiRef: p.upiRef },
          },
          tx,
        );
      }
      return r.count > 0;
    });
    if (moved) {
      await this.notifications.notify(p.customerId, 'PAYMENT', `Money reached ${p.payeeName}`, `${rupees(p.amountPaise)} reached ${p.payeeName}. UPI ref ${p.upiRef}.`);
    }
    return moved;
  }

  /**
   * TD §3 "Reversal": one transaction — lock the row, require PROCESSING +
   * PENDING_REVERSE, post the mirror entry (credit payer, debit payee or
   * EXTERNAL), set REVERSED + reversalJournalEntryId, audit UPI_PAYMENT_REVERSED.
   */
  async reverse(paymentId: string) {
    const reversed = await this.prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string; simOutcome: string | null }[]>`SELECT status, "simOutcome" FROM payments WHERE id = ${paymentId} FOR UPDATE`;
        if (!locked || locked.status !== 'PROCESSING' || locked.simOutcome !== 'PENDING_REVERSE') return null;
        const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
        const original = await tx.ledgerPosting.findMany({ where: { journalEntryId: p.journalEntryId! }, orderBy: { amountPaise: 'asc' } });
        const entry = await this.ledger.post(
          {
            type: JournalType.REVERSAL,
            description: `UPI reversal · ${p.payeeName}`,
            category: p.category,
            lines: original.map((l) => ({
              accountId: l.accountId,
              amountPaise: -l.amountPaise,
              narration: l.accountId === p.fromAccountId ? `UPI reversal · from ${p.upiId ?? p.payeeName}` : `UPI reversal · to ${p.payerHandle ?? 'payer'}`,
            })),
          },
          tx,
        );
        const updated = await tx.payment.update({
          where: { id: p.id },
          data: { status: 'REVERSED', reversalJournalEntryId: entry.id, completedAt: this.clock.now() },
        });
        await this.audit.write(
          {
            customerId: p.customerId,
            actorType: ActorType.SYSTEM,
            action: 'UPI_PAYMENT_REVERSED',
            reason: 'SIMULATED_REVERSAL',
            metadata: { paymentId: p.id, from: 'PROCESSING', to: 'REVERSED', amountPaise: p.amountPaise.toString(), upiRef: p.upiRef, journalEntryId: p.journalEntryId, reversalJournalEntryId: entry.id },
          },
          tx,
        );
        return updated;
      },
      { timeout: 30_000 },
    );
    if (reversed) {
      const amt = rupees(reversed.amountPaise);
      await this.notifications.notify(reversed.customerId, 'UPI_REVERSED', 'Money returned', `${amt} to ${reversed.payeeName} was reversed and is back in your account. UPI ref ${reversed.upiRef}.`);
      await this.upiPayments.notifyPayee(reversed, 'UPI_REVERSED', 'UPI payment reversed', `${amt} received by UPI was reversed to the sender. UPI ref ${reversed.upiRef}.`);
    }
    return reversed;
  }

  /** AWAITING_PIN past pinExpiresAt → EXPIRED. */
  async expirePins(asOf: Date = this.clock.now()) {
    const due = await this.prisma.payment.findMany({ where: { kind: 'UPI', status: 'AWAITING_PIN', pinExpiresAt: { lte: asOf } } });
    let n = 0;
    for (const p of due) if (await this.upiPayments.expireOne(p)) n++;
    return n;
  }

  /** PENDING collect requests past expiresAt → EXPIRED. */
  async expireCollects(asOf: Date = this.clock.now()) {
    const due = await this.prisma.upiCollectRequest.findMany({ where: { status: 'PENDING', expiresAt: { lte: asOf } } });
    let n = 0;
    for (const r of due) if (await this.collect.expireOne(r)) n++;
    return n;
  }
}
