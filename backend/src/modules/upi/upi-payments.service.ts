import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, Payment, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../customer-identity/audit/audit.service';
import { CustomerStatusService } from '../customer-identity/customer-status/customer-status.service';
import { AccountsService } from '../banking/accounts/accounts.service';
import { istStartOfDay, newReference, toNum } from '../banking/common/money';
import { BankingRuleError } from '../banking/common/rule-error';
import { NotificationsService } from '../banking/notifications/notifications.service';
import { PaymentsService } from '../banking/payments/payments.service';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { HandlesService } from './handles.service';
import { UpiPinService } from './upi-pin.service';
import { checkUpiLimits, coolingUntil, expiresInSeconds, isExpired, newUpiRef, simOutcome } from './upi-rules';
import { UPI, upiSimulationEnabled } from './upi.config';

type Tx = Prisma.TransactionClient;
const MOVED = ['SUCCESS', 'PROCESSING'] as const;
/** A UPI credit has reached the payee's account in these states (PROCESSING posts first; REVERSED posted then returned). */
const CREDITED = ['SUCCESS', 'PROCESSING', 'REVERSED'] as const;
export type UpiDirection = 'SENT' | 'RECEIVED';
const rupees = (paise: bigint) => `₹${(Number(paise) / 100).toLocaleString('en-IN')}`;

export interface CreateUpiPaymentInput {
  fromAccountId: string;
  payee: string;
  amountPaise: number;
  note?: string;
  source: 'MANUAL' | 'QR' | 'COLLECT';
  collectRequestId?: string;
}

/**
 * UPI payments (TD §3): create (AWAITING_PIN), authorise with the UPI PIN,
 * cancel, read. Money moves only through PaymentsService.execute (the shared
 * executor), with the UPI rules as its re-check and the primary audit row in
 * its transaction (ADR-0037, ADR-0043 §4).
 */
@Injectable()
export class UpiPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly pins: UpiPinService,
    private readonly handles: HandlesService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
    private readonly customerStatus: CustomerStatusService,
  ) {}

  // ---------------------------------------------------------------- rules

  /** UPI sent today (IST) by the customer, SUCCESS/PROCESSING. */
  async upiUsedToday(customerId: string) {
    const r = await this.prisma.payment.aggregate({
      _sum: { amountPaise: true },
      where: { customerId, kind: 'UPI', status: { in: [...MOVED] }, createdAt: { gte: istStartOfDay(this.clock.now()) } },
    });
    return r._sum.amountPaise ?? 0n;
  }

  /** UPI sent from the account since its PIN was set, or null when not cooling. */
  private async coolingUsed(accountId: string, setAt: Date) {
    if (!coolingUntil(setAt, this.clock.now())) return null;
    const r = await this.prisma.payment.aggregate({
      _sum: { amountPaise: true },
      where: { fromAccountId: accountId, kind: 'UPI', status: { in: [...MOVED] }, createdAt: { gte: setAt } },
    });
    return r._sum.amountPaise ?? 0n;
  }

  /**
   * Every rule, at create and again at authorise under the executor (BR §6.4).
   * The payment being authorised is AWAITING_PIN, so it is not in the sums.
   */
  private async checkRules(customerId: string, i: { fromAccountId: string; toAccountId: string | null; amountPaise: bigint }) {
    const from = await this.accounts.owned(customerId, i.fromAccountId);
    if (from.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_RESTRICTED', 'This account can’t send money.');
    if (i.toAccountId === from.id) throw new BankingRuleError('SAME_ACCOUNT', 'You can’t pay the same account you’re paying from.');
    if (i.toAccountId) {
      const to = await this.prisma.account.findUnique({ where: { id: i.toAccountId } });
      if (!to || to.status !== 'ACTIVE') throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'This UPI ID can’t receive money right now.');
    }
    const pin = await this.pins.requireUsable(from.id);
    checkUpiLimits({
      amountPaise: i.amountPaise,
      availablePaise: from.balancePaise + from.overdraftLimitPaise - from.holdPaise,
      upiUsedTodayPaise: await this.upiUsedToday(customerId),
      allUsedTodayPaise: await this.payments.usedToday(customerId),
      coolingUsedPaise: await this.coolingUsed(from.id, pin.setAt),
    });
    return from;
  }

  // --------------------------------------------------------------- create

  async create(customerId: string, idempotencyKey: string, input: CreateUpiPaymentInput) {
    await this.customerStatus.assertCanDebit(customerId);
    const existing = await this.prisma.payment.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey } } });
    if (existing) return this.createView(existing);

    const payee = await this.handles.resolve(customerId, input.payee);
    const amount = BigInt(input.amountPaise);
    const from = await this.checkRules(customerId, { fromAccountId: input.fromAccountId, toAccountId: payee.accountId, amountPaise: amount });
    const payerHandle = await this.handles.payerHandleFor(customerId, from.id);
    const now = this.clock.now();

    for (let attempt = 1; ; attempt++) {
      try {
        const p = await this.prisma.payment.create({
          data: {
            customerId,
            fromAccountId: from.id,
            kind: 'UPI',
            mode: 'UPI',
            toAccountId: payee.accountId,
            payeeName: payee.name,
            upiId: payee.handle,
            payerHandle,
            upiRef: newUpiRef(),
            upiSource: input.source,
            collectRequestId: input.collectRequestId ?? null,
            pinExpiresAt: new Date(now.getTime() + UPI.pinPromptTtlMs),
            amountPaise: amount,
            remarks: input.note?.trim() || null,
            category: payee.merchant?.category ?? 'Transfers',
            status: 'AWAITING_PIN',
            reference: newReference(now),
            idempotencyKey,
            createdAt: now,
          },
        });
        return this.createView(p);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          const won = await this.prisma.payment.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey } } });
          if (won) return this.createView(won); // concurrent duplicate with the same key
          if (attempt < 5) continue; // upiRef / reference collision: draw again
        }
        throw e;
      }
    }
  }

  createView(p: Payment) {
    return { paymentId: p.id, status: p.status, payeeName: p.payeeName, pinExpiresAt: p.pinExpiresAt, expiresInSeconds: p.pinExpiresAt ? expiresInSeconds(p.pinExpiresAt, this.clock.now()) : 0 };
  }

  // ------------------------------------------------------------ authorise

  async authorize(customerId: string, paymentId: string, pin: string) {
    const p = await this.owned(customerId, paymentId);
    if (p.status !== 'AWAITING_PIN') return this.viewOne(p); // retry / second device
    if (p.pinExpiresAt && isExpired(p.pinExpiresAt, this.clock.now())) {
      await this.expireOne(p);
      throw new BankingRuleError('UPI_PIN_EXPIRED', 'This payment timed out. Please start again.');
    }

    const v = await this.pins.verify(customerId, p.fromAccountId, pin);
    if (v.outcome === 'INVALID') {
      throw new BankingRuleError('UPI_PIN_INVALID', `Incorrect UPI PIN. ${v.attemptsLeft} attempt(s) left.`, { attemptsLeft: v.attemptsLeft });
    }
    if (v.outcome === 'LOCKED') {
      await this.payments.fail(p, 'UPI_PIN_LOCKED', 'Your UPI PIN is locked after 3 wrong attempts.', 'AWAITING_PIN');
      return this.viewOne(await this.reload(p.id));
    }

    const sim = simOutcome(p.amountPaise, upiSimulationEnabled());
    if (sim === 'REMOTE_DECLINE') {
      await this.payments.fail(p, 'UPI_REMOTE_DECLINED', 'Declined by the payee’s bank.', 'AWAITING_PIN');
      return this.viewOne(await this.reload(p.id));
    }

    let executedHere = false;
    const done = await this.payments.execute(p.id, {
      from: 'AWAITING_PIN',
      recheck: (row) => this.checkRules(customerId, { fromAccountId: row.fromAccountId, toAccountId: row.toAccountId, amountPaise: row.amountPaise }).then(() => undefined),
      outcome: sim ? { status: 'PROCESSING', simOutcome: sim } : { status: 'SUCCESS', simOutcome: null },
      inTx: async (tx, d) => {
        executedHere = true;
        await this.audit.write(
          {
            customerId,
            actorType: ActorType.CUSTOMER,
            actorId: customerId,
            action: 'PAYMENT_EXECUTED',
            metadata: {
              paymentId: d.id,
              kind: 'UPI',
              mode: 'UPI',
              amountPaise: d.amountPaise.toString(),
              status: d.status,
              upiRef: d.upiRef,
              payerHandle: d.payerHandle,
              payeeHandle: d.upiId,
              simOutcome: d.simOutcome,
              journalEntryId: d.journalEntryId,
            },
          },
          tx,
        );
        if (d.collectRequestId) await this.approveCollectInTx(tx, d);
      },
    });
    if (executedHere) await this.notifyExecuted(done);
    return this.viewOne(done);
  }

  /** Collect: PENDING → APPROVED in the money transaction; refused (money rolled back) if no longer pending or expired. */
  private async approveCollectInTx(tx: Tx, p: Payment) {
    const now = this.clock.now();
    const r = await tx.upiCollectRequest.updateMany({
      where: { id: p.collectRequestId!, status: 'PENDING', expiresAt: { gt: now } },
      data: { status: 'APPROVED', paymentId: p.id, decidedAt: now },
    });
    if (!r.count) throw new BankingRuleError('COLLECT_NOT_PENDING', 'This request is no longer pending.');
    const req = await tx.upiCollectRequest.findUniqueOrThrow({ where: { id: p.collectRequestId! } });
    await this.audit.write(
      {
        customerId: p.customerId,
        actorType: ActorType.CUSTOMER,
        actorId: p.customerId,
        action: 'UPI_COLLECT_APPROVED',
        metadata: { collectRequestId: req.id, from: 'PENDING', to: 'APPROVED', paymentId: p.id, requesterId: req.requesterId },
      },
      tx,
    );
  }

  private async notifyExecuted(p: Payment) {
    const amt = rupees(p.amountPaise);
    if (p.status === 'SUCCESS') {
      await this.notifications.notify(p.customerId, 'PAYMENT', `Money sent to ${p.payeeName}`, `${amt} sent by UPI. UPI ref ${p.upiRef}.`);
    } else {
      await this.notifications.notify(p.customerId, 'PAYMENT', `Sending ${amt} to ${p.payeeName}`, `${amt} is pending. We’ll update you in about a minute (sandbox). UPI ref ${p.upiRef}.`);
    }
    await this.notifyPayee(p, 'PAYMENT_RECEIVED', 'Money received', `${amt} received by UPI from ${p.payerHandle ?? 'a NEXUS customer'}. UPI ref ${p.upiRef}.`);
  }

  /** The NEXUS payee, when it is another customer. */
  async notifyPayee(p: Payment, kind: string, title: string, body: string) {
    if (!p.toAccountId) return;
    const to = await this.prisma.account.findUnique({ where: { id: p.toAccountId } });
    if (to?.customerId && to.customerId !== p.customerId) await this.notifications.notify(to.customerId, kind, title, body);
  }

  // ------------------------------------------------------ cancel / expire

  async cancel(customerId: string, paymentId: string) {
    const p = await this.owned(customerId, paymentId);
    if (p.status === 'AWAITING_PIN') {
      await this.prisma.$transaction(async (tx) => {
        const r = await tx.payment.updateMany({ where: { id: p.id, status: 'AWAITING_PIN' }, data: { status: 'CANCELLED', completedAt: this.clock.now() } });
        if (r.count) {
          await this.audit.write(
            { customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'UPI_PAYMENT_CANCELLED', metadata: { paymentId: p.id, upiRef: p.upiRef } },
            tx,
          );
        }
      });
    }
    return this.viewOne(await this.reload(p.id));
  }

  /** AWAITING_PIN → EXPIRED (5-minute PIN prompt, ADR-0044 §4). Returns whether this call moved it. */
  async expireOne(p: Payment) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.payment.updateMany({ where: { id: p.id, status: 'AWAITING_PIN' }, data: { status: 'EXPIRED', completedAt: this.clock.now() } });
      if (r.count) {
        await this.audit.write(
          { customerId: p.customerId, actorType: ActorType.SYSTEM, action: 'UPI_PAYMENT_EXPIRED', metadata: { paymentId: p.id, upiRef: p.upiRef } },
          tx,
        );
      }
      return r.count > 0;
    });
  }

  // -------------------------------------------------------------- reading

  async owned(customerId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, customerId, kind: 'UPI' } });
    if (!p) throw new NotFoundException('Payment not found.');
    return p;
  }

  private reload(id: string) {
    return this.prisma.payment.findUniqueOrThrow({ where: { id } });
  }

  /** Display name of the paying customer (first + last), else the payer handle. */
  private async payerNames(ps: Payment[]) {
    const ids = [...new Set(ps.map((p) => p.customerId))];
    const rows = ids.length ? await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
    return new Map(rows.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]));
  }

  /** Receipt/list item with the counterparty resolved (SENT: payee; RECEIVED: payer). */
  private view(p: Payment, direction: UpiDirection, names: Map<string, string>) {
    const received = direction === 'RECEIVED';
    const handle = received ? p.payerHandle ?? '' : p.upiId ?? '';
    return {
      ...this.receipt(p, direction),
      counterpartyName: received ? names.get(p.customerId) || handle || 'NEXUS customer' : p.payeeName,
      counterpartyHandle: handle,
    };
  }

  private async viewOne(p: Payment, direction: UpiDirection = 'SENT') {
    return this.view(p, direction, direction === 'RECEIVED' ? await this.payerNames([p]) : new Map());
  }

  private receipt(p: Payment, direction: UpiDirection = 'SENT') {
    return {
      paymentId: p.id,
      direction,
      status: p.status,
      upiRef: p.upiRef,
      amountPaise: toNum(p.amountPaise),
      payeeName: p.payeeName,
      payerHandle: p.payerHandle,
      payeeHandle: p.upiId,
      note: p.remarks,
      source: p.upiSource,
      createdAt: p.createdAt,
      completedAt: p.completedAt,
      failureCode: p.failureCode,
    };
  }

  /** One receipt: a payment I sent, or a UPI credit to one of my accounts (RECEIVED). */
  async get(customerId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, kind: 'UPI' } });
    if (p && p.customerId === customerId) return this.viewOne(p);
    if (p && p.toAccountId && (CREDITED as readonly string[]).includes(p.status)) {
      const mine = await this.prisma.account.findFirst({ where: { id: p.toAccountId, customerId }, select: { id: true } });
      if (mine) return this.viewOne(p, 'RECEIVED');
    }
    throw new NotFoundException('Payment not found.');
  }

  /**
   * UPI history, newest first: payments I sent (AWAITING_PIN prompts are not
   * history yet) and UPI credits to my accounts from other customers
   * (RECEIVED). A payment between two of my own accounts is listed once, as SENT.
   */
  async history(customerId: string, page = 1, pageSize = 20, direction?: UpiDirection) {
    const myAccounts = (await this.prisma.account.findMany({ where: { customerId }, select: { id: true } })).map((a) => a.id);
    const sent: Prisma.PaymentWhereInput = { customerId, status: { not: 'AWAITING_PIN' } };
    const received: Prisma.PaymentWhereInput = { customerId: { not: customerId }, toAccountId: { in: myAccounts }, status: { in: [...CREDITED] } };
    const where: Prisma.PaymentWhereInput = {
      kind: 'UPI',
      ...(direction === 'SENT' ? sent : direction === 'RECEIVED' ? received : { OR: [sent, received] }),
    };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.payment.count({ where }),
    ]);
    const names = await this.payerNames(items.filter((p) => p.customerId !== customerId));
    return { items: items.map((p) => this.view(p, p.customerId === customerId ? 'SENT' : 'RECEIVED', names)), total, page, pageSize };
  }

  /** GET /upi/limits. Cooling applies per account: `accountId` (default: primary bank account). */
  async limits(customerId: string, accountId?: string) {
    const account = accountId
      ? await this.accounts.owned(customerId, accountId)
      : await this.prisma.account.findFirst({ where: { customerId, isPrimary: true, type: { in: ['SAVINGS', 'CURRENT', 'SALARY'] } } });
    const pin = account ? await this.prisma.upiPin.findUnique({ where: { accountId: account.id } }) : null;
    const until = pin ? coolingUntil(pin.setAt, this.clock.now()) : null;
    const used = pin && until ? await this.coolingUsed(pin.accountId, pin.setAt) : null;
    return {
      perPaymentPaise: toNum(UPI.perPaymentPaise),
      dailyPaise: toNum(UPI.dailyPaise),
      usedTodayPaise: toNum(await this.upiUsedToday(customerId)),
      ...(until ? { coolingCapPaise: toNum(UPI.coolingCapPaise), coolingUsedPaise: toNum(used ?? 0n), coolingUntil: until } : {}),
    };
  }
}
