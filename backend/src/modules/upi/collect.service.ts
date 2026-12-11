import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, Prisma, UpiCollectRequest } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../customer-identity/audit/audit.service';
import { toNum } from '../banking/common/money';
import { BankingRuleError } from '../banking/common/rule-error';
import { NotificationsService } from '../banking/notifications/notifications.service';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { HandlesService } from './handles.service';
import { UpiPaymentsService } from './upi-payments.service';
import { CollectAction, collectNext, expiresInSeconds, isExpired, isNexusHandle, parseUpiQuery } from './upi-rules';
import { UPI } from './upi.config';

type Tx = Prisma.TransactionClient;
const rupees = (paise: bigint) => `₹${(Number(paise) / 100).toLocaleString('en-IN')}`;
const AUDIT_ACTION: Record<CollectAction, string> = {
  APPROVE: 'UPI_COLLECT_APPROVED',
  DECLINE: 'UPI_COLLECT_DECLINED',
  CANCEL: 'UPI_COLLECT_CANCELLED',
  EXPIRE: 'UPI_COLLECT_EXPIRED',
};

/**
 * Collect requests (BR §3.5, TD §4): PENDING → APPROVED (set in the money
 * transaction when its payment executes, see UpiPaymentsService) | DECLINED
 * (payer) | CANCELLED (requester) | EXPIRED (scheduler, 24 h). Every status
 * change is audited in the same transaction.
 */
@Injectable()
export class CollectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly handles: HandlesService,
    private readonly upiPayments: UpiPaymentsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
  ) {}

  async create(requesterId: string, idempotencyKey: string, input: { payer: string; amountPaise: number; note?: string; requesterHandle?: string }) {
    const existing = await this.prisma.upiCollectRequest.findUnique({ where: { requesterId_idempotencyKey: { requesterId, idempotencyKey } } });
    if (existing) return this.view(existing, 'outgoing');

    const parsed = parseUpiQuery(input.payer);
    if (!parsed) throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'Enter a UPI ID like name@nxbk or a 10-digit mobile number.');
    // Only NEXUS customers can be asked in the sandbox (BR §3.5); merchants are simulated externals.
    if (!isNexusHandle(parsed.handle) || (await this.prisma.upiMerchant.findUnique({ where: { handle: parsed.handle } }))) {
      throw new BankingRuleError('COLLECT_PAYER_EXTERNAL', 'You can only request money from a NEXUS UPI ID.');
    }
    const payer = await this.handles.resolve(requesterId, parsed.handle);
    if (!payer.customerId) throw new BankingRuleError('COLLECT_PAYER_EXTERNAL', 'You can only request money from a NEXUS UPI ID.');
    if (payer.customerId === requesterId) throw new BankingRuleError('SAME_ACCOUNT', 'You can’t request money from yourself.');

    const amount = BigInt(input.amountPaise);
    if (amount <= 0n) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');
    if (amount > UPI.perPaymentPaise) throw new BankingRuleError('UPI_LIMIT_PER_PAYMENT', 'UPI allows up to ₹1,00,000 per payment.');

    let requesterHandle: string | null;
    if (input.requesterHandle) {
      const h = await this.prisma.upiHandle.findUnique({ where: { handle: input.requesterHandle.trim().toLowerCase() } });
      if (!h || h.customerId !== requesterId) throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'Choose one of your own UPI IDs.');
      requesterHandle = h.handle;
    } else {
      requesterHandle = (await this.prisma.upiHandle.findFirst({ where: { customerId: requesterId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }))?.handle ?? null;
    }
    if (!requesterHandle) throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'You don’t have a UPI ID yet.');

    const now = this.clock.now();
    let created: UpiCollectRequest;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const r = await tx.upiCollectRequest.create({
          data: {
            requesterId,
            requesterHandle,
            payerId: payer.customerId!,
            payerHandle: payer.handle,
            amountPaise: amount,
            note: input.note?.trim() || null,
            expiresAt: new Date(now.getTime() + UPI.collectTtlMs),
            createdAt: now,
            idempotencyKey,
          },
        });
        await this.audit.write(
          {
            customerId: requesterId,
            actorType: ActorType.CUSTOMER,
            actorId: requesterId,
            action: 'UPI_COLLECT_CREATED',
            metadata: { collectRequestId: r.id, to: 'PENDING', payerId: r.payerId, amountPaise: amount.toString() },
          },
          tx,
        );
        return r;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const won = await this.prisma.upiCollectRequest.findUniqueOrThrow({ where: { requesterId_idempotencyKey: { requesterId, idempotencyKey } } });
        return this.view(won, 'outgoing');
      }
      throw e;
    }
    await this.notifications.notify(
      created.payerId,
      'UPI_COLLECT_REQUEST',
      `${requesterHandle} requested ${rupees(amount)}`,
      'Approving will send money from your account. Only approve if you know this person.',
    );
    return this.view(created, 'outgoing');
  }

  async list(customerId: string, role: 'incoming' | 'outgoing') {
    const rows = await this.prisma.upiCollectRequest.findMany({
      where: role === 'incoming' ? { payerId: customerId } : { requesterId: customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return Promise.all(rows.map((r) => this.view(r, role)));
  }

  /** Payer approves: creates (or returns) the payment to authorise with the PIN (TD §5). */
  async approve(payerId: string, id: string, idempotencyKey: string, input: { fromAccountId: string }) {
    const r = await this.ownedAsPayer(payerId, id);
    const replay = await this.prisma.payment.findUnique({ where: { customerId_idempotencyKey: { customerId: payerId, idempotencyKey } } });
    if (replay) return this.upiPayments.createView(replay);
    if (r.status === 'APPROVED' && r.paymentId) {
      return this.upiPayments.createView(await this.prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } })); // approved twice (BR §8)
    }
    collectNext(r.status, 'APPROVE'); // throws COLLECT_NOT_PENDING unless PENDING
    if (isExpired(r.expiresAt, this.clock.now())) {
      await this.expireOne(r);
      throw new BankingRuleError('COLLECT_NOT_PENDING', 'This request has expired.', { status: 'EXPIRED' });
    }
    const live = await this.prisma.payment.findFirst({
      where: { collectRequestId: r.id, customerId: payerId, status: 'AWAITING_PIN', pinExpiresAt: { gt: this.clock.now() } },
    });
    if (live) return this.upiPayments.createView(live);
    return this.upiPayments.create(payerId, idempotencyKey, {
      fromAccountId: input.fromAccountId,
      payee: r.requesterHandle,
      amountPaise: Number(r.amountPaise),
      note: r.note ?? undefined,
      source: 'COLLECT',
      collectRequestId: r.id,
    });
  }

  async decline(payerId: string, id: string) {
    const r = await this.ownedAsPayer(payerId, id);
    return this.decide(r, 'DECLINE', payerId);
  }

  async cancel(requesterId: string, id: string) {
    const r = await this.prisma.upiCollectRequest.findFirst({ where: { id, requesterId } });
    if (!r) throw new NotFoundException('Request not found.');
    return this.decide(r, 'CANCEL', requesterId);
  }

  /** PENDING → EXPIRED (scheduler). Returns whether this call moved it. */
  async expireOne(r: UpiCollectRequest) {
    return this.prisma.$transaction((tx) => this.transition(tx, r, 'EXPIRE', null));
  }

  // ------------------------------------------------------------- internal

  private async ownedAsPayer(payerId: string, id: string) {
    const r = await this.prisma.upiCollectRequest.findFirst({ where: { id, payerId } });
    if (!r) throw new NotFoundException('Request not found.');
    return r;
  }

  private async decide(r: UpiCollectRequest, action: 'DECLINE' | 'CANCEL', actorId: string) {
    collectNext(r.status, action);
    if (isExpired(r.expiresAt, this.clock.now())) {
      await this.expireOne(r);
      throw new BankingRuleError('COLLECT_NOT_PENDING', 'This request has expired.', { status: 'EXPIRED' });
    }
    const moved = await this.prisma.$transaction((tx) => this.transition(tx, r, action, actorId));
    if (!moved) throw new BankingRuleError('COLLECT_NOT_PENDING', 'This request is no longer pending.');
    const amt = rupees(r.amountPaise);
    if (action === 'DECLINE') await this.notifications.notify(r.requesterId, 'UPI_COLLECT_DECLINED', 'Request declined', `${r.payerHandle} declined your request for ${amt}.`);
    else await this.notifications.notify(r.payerId, 'UPI_COLLECT_CANCELLED', 'Request withdrawn', `${r.requesterHandle} withdrew the request for ${amt}.`);
    const fresh = await this.prisma.upiCollectRequest.findUniqueOrThrow({ where: { id: r.id } });
    return this.view(fresh, action === 'DECLINE' ? 'incoming' : 'outgoing');
  }

  /**
   * Conditional PENDING → target with its audit row in the same transaction.
   * A payment still waiting for the payer's PIN is cancelled with it.
   */
  private async transition(tx: Tx, r: UpiCollectRequest, action: Exclude<CollectAction, 'APPROVE'>, actorId: string | null) {
    const to = collectNext('PENDING', action);
    const now = this.clock.now();
    const res = await tx.upiCollectRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: to, decidedAt: now } });
    if (!res.count) return false;
    const waiting = await tx.payment.findMany({ where: { collectRequestId: r.id, status: 'AWAITING_PIN' } });
    for (const p of waiting) {
      const c = await tx.payment.updateMany({ where: { id: p.id, status: 'AWAITING_PIN' }, data: { status: 'CANCELLED', completedAt: now } });
      if (c.count) {
        await this.audit.write(
          { customerId: p.customerId, actorType: ActorType.SYSTEM, action: 'UPI_PAYMENT_CANCELLED', reason: `COLLECT_${to}`, metadata: { paymentId: p.id, collectRequestId: r.id } },
          tx,
        );
      }
    }
    await this.audit.write(
      {
        customerId: action === 'CANCEL' ? r.requesterId : r.payerId,
        actorType: actorId ? ActorType.CUSTOMER : ActorType.SYSTEM,
        actorId,
        action: AUDIT_ACTION[action],
        metadata: { collectRequestId: r.id, from: 'PENDING', to, requesterId: r.requesterId, payerId: r.payerId },
      },
      tx,
    );
    return true;
  }

  private async view(r: UpiCollectRequest, role: 'incoming' | 'outgoing') {
    const [requester, payer, flagged] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: r.requesterId }, select: { firstName: true, lastName: true } }),
      this.prisma.customer.findUnique({ where: { id: r.payerId }, select: { firstName: true, lastName: true } }),
      this.prisma.upiFlaggedHandle.findUnique({ where: { handle: r.requesterHandle } }),
    ]);
    // "New": the payer has never sent money to this requester before (BR §3.5 warning).
    let requesterNew = false;
    if (role === 'incoming') {
      const theirs = await this.prisma.account.findMany({ where: { customerId: r.requesterId }, select: { id: true } });
      const prior = await this.prisma.payment.count({
        where: { customerId: r.payerId, toAccountId: { in: theirs.map((a) => a.id) }, status: 'SUCCESS', OR: [{ collectRequestId: null }, { collectRequestId: { not: r.id } }] },
      });
      requesterNew = prior === 0;
    }
    return {
      id: r.id,
      requesterHandle: r.requesterHandle,
      requesterName: requester ? `${requester.firstName} ${requester.lastName}` : null,
      payerHandle: r.payerHandle,
      payerName: payer ? `${payer.firstName} ${payer.lastName}` : null,
      amountPaise: toNum(r.amountPaise),
      note: r.note,
      status: r.status,
      paymentId: r.paymentId,
      expiresAt: r.expiresAt,
      expiresInSeconds: r.status === 'PENDING' ? expiresInSeconds(r.expiresAt, this.clock.now()) : 0,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      requesterFlagged: !!flagged,
      requesterNew,
    };
  }
}
