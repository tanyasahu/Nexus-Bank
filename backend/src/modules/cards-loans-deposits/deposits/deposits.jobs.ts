import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ActorType, JournalType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import {
  COMING_UP_PROVIDERS,
  ComingUpItem,
  ComingUpProvider,
  Registry,
  SCHEDULED_JOBS,
  ScheduledJob,
} from '../../banking/common/registries';
import { ACCOUNT_RESTRICTED, BankingRuleError, isFreezeError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { Day, dayFromIstInstant, dayFromStored, isQuarterEnd, istStart, parseYmd, quarterLabel, runAccrual, storedDate, ymd } from './deposit-math';
import { inr, kindLabel } from './deposits.service';

type Tx = Prisma.TransactionClient;

/**
 * Deposit scheduler jobs (TD §6 jobs 3, 8, 9) and the RD coming-up provider
 * (TD §5.1). Every mutation locks the deposit row first, re-checks its
 * status, and saves the accrual cursor in the same transaction as the post,
 * so every job is safe to re-run.
 */
@Injectable()
export class DepositsJobs implements OnModuleInit, ComingUpProvider {
  private readonly logger = new Logger(DepositsJobs.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
    @Inject(SCHEDULED_JOBS) private readonly jobs: Registry<ScheduledJob>,
    @Inject(COMING_UP_PROVIDERS) private readonly comingUpProviders: Registry<ComingUpProvider>,
  ) {}

  onModuleInit() {
    this.jobs.register({ name: 'deposits.collectRdInstalments', slot: 'BEFORE_TRANSFERS', run: () => this.collectRdInstalments() });
    this.jobs.register({ name: 'deposits.accrue', slot: 'AFTER_INTEREST', run: () => this.accrue() });
    this.jobs.register({ name: 'deposits.matureDue', slot: 'AFTER_INTEREST', run: () => this.matureDue() });
    this.comingUpProviders.register(this);
  }

  private today(): Day {
    return dayFromIstInstant(this.clock.now());
  }

  private lockDeposit(tx: Tx, id: string) {
    return tx.$queryRaw`SELECT id FROM deposits WHERE id = ${id} FOR UPDATE`;
  }

  // ---------------------------------------------------------------- job 3: RD collection

  async collectRdInstalments() {
    const today = this.today();
    const due = await this.prisma.rdInstalment.findMany({
      where: {
        OR: [{ status: 'SCHEDULED', dueDate: { lte: storedDate(today) } }, { status: 'OVERDUE' }],
        AND: [{ OR: [{ lastAttemptOn: null }, { lastAttemptOn: { lt: storedDate(today) } }] }],
      },
      orderBy: [{ depositId: 'asc' }, { seq: 'asc' }],
    });
    const failedDeposits = new Set<string>();
    for (const inst of due) {
      if (failedDeposits.has(inst.depositId)) continue; // later instalments wait for tomorrow
      try {
        const ok = await this.collectOne(inst.depositId, inst.id, today);
        if (!ok) failedDeposits.add(inst.depositId);
      } catch (e) {
        failedDeposits.add(inst.depositId);
        this.logger.error(`RD instalment ${inst.id} failed`, e as Error);
      }
    }
  }

  /** One instalment, in its own transaction. Returns false on a funds failure. */
  async collectOne(depositId: string, instalmentId: string, today: Day): Promise<boolean> {
    let collected: { customerId: string; number: string; seq: number; n: number; amount: bigint; product: 'REGULAR_FD' | 'TAX_SAVER_FD' | 'RECURRING' } | null = null;
    try {
      collected = await this.prisma.$transaction(
        async (tx) => {
          await this.lockDeposit(tx, depositId);
          await tx.$queryRaw`SELECT id FROM rd_instalments WHERE id = ${instalmentId} FOR UPDATE`;
          const d = await tx.deposit.findUniqueOrThrow({ where: { id: depositId } });
          const inst = await tx.rdInstalment.findUniqueOrThrow({ where: { id: instalmentId } });
          const attempted = inst.lastAttemptOn && dayFromStored(inst.lastAttemptOn) >= today;
          if (d.status !== 'ACTIVE' || today >= dayFromStored(d.maturityDate)) return null;
          if (!['SCHEDULED', 'OVERDUE'].includes(inst.status) || attempted) return null;
          if (inst.status === 'SCHEDULED' && dayFromStored(inst.dueDate) > today) return null;
          const description = `RD instalment ${inst.seq}/${d.tenureMonths} · ${d.depositNumber}`;
          const entry = await this.ledger.post(
            {
              type: JournalType.DEPOSIT_FUNDING,
              description,
              lines: [
                { accountId: d.linkedAccountId, amountPaise: -inst.amountPaise, narration: description },
                { accountId: d.ledgerAccountId, amountPaise: inst.amountPaise, narration: `RD instalment ${inst.seq}/${d.tenureMonths}` },
              ],
            },
            tx,
          );
          await tx.rdInstalment.update({
            where: { id: inst.id },
            data: { status: 'PAID', paidOn: storedDate(today), lastAttemptOn: storedDate(today), journalEntryId: entry.id },
          });
          await tx.deposit.update({ where: { id: d.id }, data: { paidInPaise: { increment: inst.amountPaise } } });
          // ADR-0037: audit commits with the instalment posting.
          await this.audit.write(
            {
              customerId: d.customerId,
              actorType: ActorType.SYSTEM,
              action: 'RD_INSTALMENT_COLLECTED',
              metadata: { depositId, instalmentId, seq: inst.seq, amountPaise: Number(inst.amountPaise), from: 'DUE', to: 'PAID' },
            },
            tx,
          );
          return { customerId: d.customerId, number: d.depositNumber, seq: inst.seq, n: d.tenureMonths, amount: inst.amountPaise, product: d.product };
        },
        { timeout: 30_000 },
      );
    } catch (e) {
      if (!(e instanceof BankingRuleError)) throw e;
      // Rolled back; record the failure in its own guarded write (TD §4.2).
      const res = await this.prisma.rdInstalment.updateMany({
        where: {
          id: instalmentId,
          status: { in: ['SCHEDULED', 'OVERDUE'] },
          OR: [{ lastAttemptOn: null }, { lastAttemptOn: { lt: storedDate(today) } }],
        },
        data: { status: 'OVERDUE', lastAttemptOn: storedDate(today) },
      });
      if (res.count === 1) {
        const d = await this.prisma.deposit.findUniqueOrThrow({ where: { id: depositId } });
        const inst = await this.prisma.rdInstalment.findUniqueOrThrow({ where: { id: instalmentId } });
        await this.notifications.notify(
          d.customerId,
          'RD_INSTALMENT_FAILED',
          `RD instalment ${inr(inst.amountPaise)} didn’t go — we’ll retry tomorrow`,
          `We couldn’t collect instalment ${inst.seq}/${d.tenureMonths} for RD ${d.depositNumber}. We'll try again tomorrow. No penalty is charged in the sandbox.`,
        );
        await this.audit.write({
          customerId: d.customerId,
          actorType: ActorType.SYSTEM,
          action: 'RD_INSTALMENT_FAILED',
          metadata: { depositId, instalmentId, seq: inst.seq, amountPaise: Number(inst.amountPaise), failureCode: isFreezeError(e) ? ACCOUNT_RESTRICTED : e.code },
        });
      }
      return false;
    }
    if (collected) {
      await this.notifications.notify(
        collected.customerId,
        'RD_INSTALMENT_PAID',
        `RD instalment ${inr(collected.amount)} paid`,
        `Instalment ${collected.seq}/${collected.n} for RD ${collected.number} was collected.`,
      );
    }
    return true;
  }

  // ---------------------------------------------------------------- job 8: accrual

  async accrue() {
    const today = this.today();
    const active = await this.prisma.deposit.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const { id } of active) {
      try {
        await this.accrueDeposit(id, today);
      } catch (e) {
        this.logger.error(`Deposit accrual failed for ${id}`, e as Error);
      }
    }
  }

  /** Accrues through min(today − 1, maturity − 1), one transaction per quarter segment. */
  async accrueDeposit(id: string, today: Day) {
    try {
      await this.accrueDepositTx(id, today);
    } catch (e) {
      if (!this.skipIfFrozen(e, 'Interest', id)) throw e;
    }
  }

  private async accrueDepositTx(id: string, today: Day) {
    for (let guard = 0; guard < 100; guard++) {
      const step = await this.prisma.$transaction((tx) => this.accrueSegment(tx, id, today - 1), { timeout: 30_000 });
      if (step.posted) await this.afterInterest(step.posted);
      if (step.done) return;
    }
  }

  /** TD §6.4: a total-frozen owner can't receive interest; skip quietly, nothing was written, the next run retries. */
  private skipIfFrozen(e: unknown, what: string, id: string): boolean {
    if (!isFreezeError(e)) return false;
    this.logger.warn(`${what} for deposit ${id} skipped: customer is frozen`);
    return true;
  }

  /**
   * One segment: lock, re-read the cursor, accrue up to the next quarter end
   * (or `through`), post a quarter-end amount and save the cursor — all in
   * `tx`. Also used inside matureDue's transaction.
   */
  async accrueSegment(tx: Tx, id: string, through: Day) {
    await this.lockDeposit(tx, id);
    const d = await tx.deposit.findUniqueOrThrow({ where: { id } });
    if (d.status !== 'ACTIVE') return { done: true, posted: null };
    const last = Math.min(through, dayFromStored(d.maturityDate) - 1);
    const start = d.lastAccruedOn ? dayFromStored(d.lastAccruedOn) + 1 : dayFromStored(d.openedOn);
    if (start > last) return { done: true, posted: null };
    let end = start;
    while (end < last && !isQuarterEnd(end)) end++;

    const postings = await tx.ledgerPosting.findMany({
      where: { accountId: d.ledgerAccountId, valueDate: { lt: istStart(end + 1) } },
      select: { valueDate: true, amountPaise: true },
    });
    const capitalise = d.payout === 'CUMULATIVE';
    const run = runAccrual({
      events: postings.map((p) => ({ day: dayFromIstInstant(p.valueDate), amountPaise: p.amountPaise })),
      fromDay: start,
      toDay: end,
      rateBps: d.rateBps,
      accruedMilliPaise: d.accruedMilliPaise,
      capitalise,
    });
    const post = run.posts[0] ?? null; // at most one: segments end on a quarter end
    if (post) {
      const interestAcct = await this.bootstrap.systemAccountId(SYSTEM.INTEREST);
      const q = quarterLabel(post.quarterEnd);
      const target = capitalise ? d.ledgerAccountId : d.linkedAccountId;
      const description = capitalise ? `Deposit interest · ${d.depositNumber} · ${q}` : `FD interest · ${d.depositNumber} · ${q}`;
      await this.ledger.post(
        {
          type: JournalType.DEPOSIT_INTEREST,
          description,
          category: capitalise ? null : 'Interest',
          valueDate: istStart(post.quarterEnd + 1),
          lines: [
            { accountId: interestAcct, amountPaise: -post.amountPaise, narration: `Deposit interest · ${d.depositNumber}` },
            { accountId: target, amountPaise: post.amountPaise, narration: capitalise ? `Interest · ${q}` : description },
          ],
        },
        tx,
      );
      // ADR-0037: audit commits with the interest posting.
      await this.audit.write(
        {
          customerId: d.customerId,
          actorType: ActorType.SYSTEM,
          action: 'DEPOSIT_INTEREST_CREDITED',
          metadata: { depositId: d.id, amountPaise: Number(post.amountPaise), quarterEnd: ymd(post.quarterEnd), capitalised: capitalise },
        },
        tx,
      );
    }
    await tx.deposit.update({
      where: { id },
      data: {
        accruedMilliPaise: run.accruedMilliPaise,
        lastAccruedOn: storedDate(end),
        ...(post ? (capitalise ? { interestCreditedPaise: { increment: post.amountPaise } } : { interestPaidOutPaise: { increment: post.amountPaise } }) : {}),
      },
    });
    return {
      done: end >= last,
      posted: post ? { customerId: d.customerId, depositId: d.id, number: d.depositNumber, product: d.product, amount: post.amountPaise, quarterEnd: post.quarterEnd, capitalise } : null,
    };
  }

  private async afterInterest(p: { customerId: string; depositId: string; number: string; product: 'REGULAR_FD' | 'TAX_SAVER_FD' | 'RECURRING'; amount: bigint; quarterEnd: Day; capitalise: boolean }) {
    await this.notifications.notify(
      p.customerId,
      'DEPOSIT_INTEREST',
      `${kindLabel(p.product)} ${p.number} · ${quarterLabel(p.quarterEnd)} interest ${inr(p.amount)}`,
      p.capitalise ? `${inr(p.amount)} interest was added to your deposit.` : `${inr(p.amount)} interest was paid to your linked account.`,
    );
  }

  // ---------------------------------------------------------------- job 9: maturity

  async matureDue() {
    const today = this.today();
    const due = await this.prisma.deposit.findMany({ where: { status: 'ACTIVE', maturityDate: { lte: storedDate(today) } }, select: { id: true } });
    for (const { id } of due) {
      try {
        await this.matureOne(id, today);
      } catch (e) {
        this.logger.error(`Deposit maturity failed for ${id}`, e as Error);
      }
    }
  }

  async matureOne(id: string, today: Day) {
    try {
      await this.matureOneTx(id, today);
    } catch (e) {
      if (!this.skipIfFrozen(e, 'Maturity', id)) throw e;
    }
  }

  private async matureOneTx(id: string, today: Day) {
    const posted: NonNullable<Awaited<ReturnType<DepositsJobs['accrueSegment']>>['posted']>[] = [];
    const matured = await this.prisma.$transaction(
      async (tx) => {
        await this.lockDeposit(tx, id);
        let d = await tx.deposit.findUniqueOrThrow({ where: { id } });
        const maturity = dayFromStored(d.maturityDate);
        if (d.status !== 'ACTIVE' || maturity > today) return null;
        // Complete the accrual through maturity − 1 inside this transaction (TD §6 job 9 step 2).
        for (let guard = 0; guard < 100; guard++) {
          const step = await this.accrueSegment(tx, id, maturity - 1);
          if (step.posted) posted.push(step.posted);
          if (step.done) break;
        }
        d = await tx.deposit.findUniqueOrThrow({ where: { id } });
        const account = await tx.account.findUniqueOrThrow({ where: { id: d.ledgerAccountId } });
        const final = d.accruedMilliPaise / 1000n;
        const capitalise = d.payout === 'CUMULATIVE';
        const moved = account.balancePaise + (capitalise ? final : 0n);
        const label = `${kindLabel(d.product)} ${d.depositNumber} matured`;
        const interestAcct = await this.bootstrap.systemAccountId(SYSTEM.INTEREST);
        const lines = [];
        if (final > 0n) {
          lines.push({ accountId: interestAcct, amountPaise: -final, narration: `Deposit interest · ${d.depositNumber}` });
          lines.push({ accountId: capitalise ? d.ledgerAccountId : d.linkedAccountId, amountPaise: final, narration: capitalise ? 'Interest at maturity' : `FD interest · ${d.depositNumber} · at maturity` });
        }
        if (moved > 0n) {
          lines.push({ accountId: d.ledgerAccountId, amountPaise: -moved, narration: label });
          lines.push({ accountId: d.linkedAccountId, amountPaise: moved, narration: label });
        }
        if (lines.length) await this.ledger.post({ type: JournalType.DEPOSIT_MATURITY, description: label, lines }, tx);
        await tx.rdInstalment.updateMany({ where: { depositId: id, status: { in: ['SCHEDULED', 'OVERDUE'] } }, data: { status: 'FORFEITED' } });
        await tx.deposit.update({
          where: { id },
          data: {
            status: 'MATURED',
            closedOn: storedDate(today),
            closingPayoutPaise: moved,
            accruedMilliPaise: d.accruedMilliPaise - final * 1000n,
            ...(final > 0n ? (capitalise ? { interestCreditedPaise: { increment: final } } : { interestPaidOutPaise: { increment: final } }) : {}),
          },
        });
        await tx.account.update({ where: { id: d.ledgerAccountId }, data: { status: 'CLOSED' } });
        await this.audit.write(
          {
            customerId: d.customerId,
            actorType: ActorType.SYSTEM,
            action: 'DEPOSIT_MATURED',
            metadata: { depositId: id, payoutPaise: Number(moved), finalInterestPaise: Number(final), from: 'ACTIVE', to: 'MATURED' },
          },
          tx,
        );
        return { customerId: d.customerId, number: d.depositNumber, product: d.product, moved, final, capitalise };
      },
      { timeout: 60_000 },
    );
    for (const p of posted) await this.afterInterest(p);
    if (matured) {
      const credited = matured.moved + (matured.capitalise ? 0n : matured.final);
      await this.notifications.notify(
        matured.customerId,
        'DEPOSIT_MATURED',
        `${kindLabel(matured.product)} ${matured.number} matured: ${inr(credited)} credited`,
        `${inr(credited)} was credited to your linked account.`,
      );
    }
  }

  // ---------------------------------------------------------------- coming up (TD §5.1)

  async comingUp(customerId: string, from: string, to: string): Promise<ComingUpItem[]> {
    const fromDay = parseYmd(from);
    const toDay = parseYmd(to);
    const deposits = await this.prisma.deposit.findMany({ where: { customerId, status: 'ACTIVE', product: 'RECURRING' } });
    if (!deposits.length) return [];
    const byId = new Map(deposits.map((d) => [d.id, d]));
    const insts = await this.prisma.rdInstalment.findMany({
      where: {
        depositId: { in: deposits.map((d) => d.id) },
        OR: [{ status: 'OVERDUE' }, { status: 'SCHEDULED', dueDate: { lte: storedDate(toDay) } }],
      },
      orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }],
    });
    return insts
      .filter((i) => dayFromStored(i.dueDate) < dayFromStored(byId.get(i.depositId)!.maturityDate))
      .map((i) => {
        const d = byId.get(i.depositId)!;
        // Overdue (or due-but-not-yet-collected) instalments are retried daily: shown as today.
        const day = Math.max(dayFromStored(i.dueDate), fromDay);
        return {
          kind: 'RD_INSTALMENT' as const,
          title: `RD instalment ${i.seq}/${d.tenureMonths} · ${d.depositNumber}`,
          amountPaise: Number(i.amountPaise),
          date: ymd(day),
          autoPay: true,
          cardId: null,
          loanId: null,
          depositId: d.id,
        };
      });
  }
}
