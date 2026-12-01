import { Injectable, Logger } from '@nestjs/common';
import { ActorType, CardChannel, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { BankingRuleError, isFreezeError } from '../../banking/common/rule-error';
import { LedgerService } from '../../banking/ledger/ledger.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { CHANNEL_KEY, dailyLimitCheck, dateOnly, DECLINE_TEXT, purchaseCheck } from './card-rules';
import { cardLimits, CardsService, lockCard } from './cards.service';

export interface PurchaseInput {
  merchant: string;
  amountPaise: number;
  channel: CardChannel;
  international: boolean;
}

/** A decline found inside the purchase transaction; thrown to roll it back. */
class Decline extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/**
 * Sandbox purchase simulator (TD §5.2, §7; ADR-0020 §3). No card network is
 * contacted: an approved purchase posts to the CARD_SETTLEMENT system account.
 */
@Injectable()
export class CardPurchaseService {
  private readonly logger = new Logger(CardPurchaseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly cards: CardsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async simulate(customerId: string, cardId: string, input: PurchaseInput, idempotencyKey: string) {
    const card = await this.cards.owned(customerId, cardId);
    const prior = await this.prisma.cardTransaction.findUnique({ where: { cardId_idempotencyKey: { cardId, idempotencyKey } } });
    if (prior) return this.response(prior.id, prior.status, prior.declineCode, prior.amountPaise, null, null);

    const amount = BigInt(input.amountPaise);
    const merchant = input.merchant.trim();
    const today = this.cards.today();
    const settlement = await this.bootstrap.systemAccountId(SYSTEM.CARD_SETTLEMENT);

    try {
      const out = await this.prisma.$transaction(
        async (tx) => {
          // 1. card row lock, 2. re-read status and controls (TD §7)
          const c = await lockCard(tx, cardId);
          const limits = cardLimits(c);
          const staticCode = purchaseCheck({ ...c, limits }, { channel: input.channel, amountPaise: amount, international: input.international });
          if (staticCode) throw new Decline(staticCode);
          // 7. daily limit — usage read under the card lock
          const used = (await this.cards.usageToday(c.accountId, tx))[CHANNEL_KEY[input.channel]];
          const dl = dailyLimitCheck(limits[CHANNEL_KEY[input.channel]], used, amount);
          if (dl) throw new Decline(dl);
          // 8. funds / credit — the ledger's available-balance check
          let entry;
          try {
            entry = await this.ledger.post(
              {
                type: 'CARD_PURCHASE',
                description: c.kind === 'DEBIT' ? `Card ••${c.panLast4} · ${merchant}` : merchant,
                category: 'Card spends',
                lines: [
                  { accountId: c.accountId, amountPaise: -amount, narration: c.kind === 'DEBIT' ? `Card ••${c.panLast4} · ${merchant}` : merchant },
                  { accountId: settlement, amountPaise: amount, narration: `Card purchase · ${merchant}` },
                ],
              },
              tx,
            );
          } catch (e) {
            // ADR-0029: a customer freeze is a recorded decline like any other, not an error page.
            if (isFreezeError(e)) throw new Decline('ACCOUNT_RESTRICTED');
            if (e instanceof BankingRuleError && e.code === 'INSUFFICIENT_FUNDS') {
              throw new Decline(c.kind === 'CREDIT' ? 'CREDIT_LIMIT_EXCEEDED' : 'INSUFFICIENT_FUNDS');
            }
            throw e;
          }
          const t = await tx.cardTransaction.create({
            data: {
              cardId,
              accountId: c.accountId,
              channel: input.channel,
              merchant,
              international: input.international,
              amountPaise: amount,
              status: 'APPROVED',
              businessDate: dateOnly(today),
              journalEntryId: entry.id,
              idempotencyKey,
              createdAt: this.clock.now(),
            },
          });
          // ADR-0037: the purchase's audit row commits with the money movement.
          await this.auditPurchase(customerId, cardId, t.id, 'APPROVED', null, amount, input, tx);
          const acct = await tx.account.findUniqueOrThrow({ where: { id: c.accountId } });
          return { t, reference: entry.reference, availableAfter: acct.balancePaise + acct.overdraftLimitPaise - acct.holdPaise };
        },
        { timeout: 30_000 },
      );
      return this.response(out.t.id, 'APPROVED', null, amount, out.reference, out.availableAfter);
    } catch (e) {
      if (!(e instanceof Decline)) throw e;
      // Rolled back; record the decline in its own idempotent write (TD §4.2, §7).
      let t;
      try {
        t = await this.prisma.cardTransaction.create({
          data: {
            cardId,
            accountId: card.accountId,
            channel: input.channel,
            merchant,
            international: input.international,
            amountPaise: amount,
            status: 'DECLINED',
            declineCode: e.code,
            businessDate: dateOnly(today),
            idempotencyKey,
            createdAt: this.clock.now(),
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const p = await this.prisma.cardTransaction.findUniqueOrThrow({ where: { cardId_idempotencyKey: { cardId, idempotencyKey } } });
          return this.response(p.id, p.status, p.declineCode, p.amountPaise, null, null);
        }
        throw err;
      }
      await this.notifications.notify(customerId, 'CARD_TXN_DECLINED', `Card payment declined: ${DECLINE_TEXT[e.code]}`, `${merchant} · card ••${card.panLast4}. No money was taken.`);
      // ADR-0037 section 3: a decline has no transaction to join; failures are logged, not swallowed silently.
      try {
        await this.auditPurchase(customerId, cardId, t.id, 'DECLINED', e.code, amount, input);
      } catch (err) {
        this.logger.error(`CARD_PURCHASE_SIMULATED audit failed for declined transaction ${t.id}`, err as Error);
      }
      return this.response(t.id, 'DECLINED', e.code, amount, null, null);
    }
  }

  private auditPurchase(customerId: string, cardId: string, transactionId: string, status: string, declineCode: string | null, amount: bigint, input: PurchaseInput, tx?: Prisma.TransactionClient) {
    return this.audit.write(
      {
        customerId,
        actorType: ActorType.CUSTOMER,
        actorId: customerId,
        action: 'CARD_PURCHASE_SIMULATED',
        metadata: { cardId, transactionId, status, declineCode, amountPaise: Number(amount), channel: input.channel, international: input.international },
      },
      tx,
    );
  }

  private response(transactionId: string, status: string, declineCode: string | null, amount: bigint, reference: string | null, availableAfter: bigint | null) {
    return {
      transactionId,
      status,
      declineCode,
      declineText: declineCode ? DECLINE_TEXT[declineCode] ?? null : null,
      amountPaise: Number(amount),
      reference,
      availableAfterPaise: availableAfter === null ? null : Number(availableAfter),
    };
  }
}
