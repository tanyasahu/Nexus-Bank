import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, Card, CardChannel, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { isBankAccountType } from '../../banking/common/account-types';
import { istDate, maskAccount, toNum } from '../../banking/common/money';
import { BankingRuleError } from '../../banking/common/rule-error';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import {
  CardKindT,
  CONTACTLESS_TXN_CAP_PAISE,
  dateOnly,
  DECLINE_TEXT,
  dateStr,
  defaultLimits,
  istDayStart,
  Limits,
  maxLimits,
  pickPanLast4,
  toPayPaise,
  validateLimits,
} from './card-rules';
import { CARD_PRODUCT_NAMES, CARD_VALIDITY_YEARS } from './cards.constants';

type Tx = Prisma.TransactionClient;

export interface ControlsPatchInput {
  onlineEnabled?: boolean;
  internationalEnabled?: boolean;
  contactlessEnabled?: boolean;
  limits?: { atmPaise?: number; posPaise?: number; onlinePaise?: number; contactlessPaise?: number };
}

export const cardLimits = (c: Card): Limits => ({
  atm: c.atmLimitPaise,
  pos: c.posLimitPaise,
  online: c.onlineLimitPaise,
  contactless: c.contactlessLimitPaise,
});
const amounts = (l: Limits) => ({ atmPaise: Number(l.atm), posPaise: Number(l.pos), onlinePaise: Number(l.online), contactlessPaise: Number(l.contactless) });

/** TD §4.2: every card mutation starts with the card row lock, then re-reads. */
export async function lockCard(tx: Tx, id: string): Promise<Card> {
  await tx.$queryRaw`SELECT id FROM cards WHERE id = ${id} FOR UPDATE`;
  return tx.card.findUniqueOrThrow({ where: { id } });
}

/** Expiry month/year: issue month (IST) + 5 years (ADR-0019 §2). */
export function expiryFor(now: Date) {
  const [y, m] = istDate(now).split('-').map(Number);
  return { expiryMonth: m, expiryYear: y + CARD_VALIDITY_YEARS };
}

export async function freshPanLast4(tx: Tx | PrismaService, customerId: string) {
  const taken = await tx.card.findMany({ where: { customerId, status: { not: 'BLOCKED' } }, select: { panLast4: true } });
  return pickPanLast4(new Set(taken.map((t) => t.panLast4)));
}

/** Cards: issue, read, controls, lock/unlock, block & replace (TD §3.1, §5.2; ADR-0019). */
@Injectable()
export class CardsService {
  private readonly logger = new Logger(CardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  today() {
    return istDate(this.clock.now());
  }

  // ---------------------------------------------------------------- debit issue (ADR-0019 §1)

  /**
   * Issues the account's debit card if it has no non-blocked one. Idempotent:
   * `activeDebitForAccountId` is unique, so a concurrent second issue fails the
   * insert and is treated as "already issued".
   */
  async issueDebitFor(accountId: string, reason: 'ACCOUNT_OPENED' | 'BACKFILL'): Promise<Card | null> {
    const account = await this.prisma.account.findUnique({ where: { id: accountId }, include: { customer: true } });
    if (!account || !account.customer || !isBankAccountType(account.type) || account.status !== 'ACTIVE') return null;
    if (await this.prisma.card.findUnique({ where: { activeDebitForAccountId: accountId } })) return null;
    const kind: CardKindT = 'DEBIT';
    const limits = defaultLimits(kind, null);
    const now = this.clock.now();
    let card: Card;
    try {
      card = await this.prisma.$transaction(async (tx) => {
       const created = await tx.card.create({
        data: {
          customerId: account.customer!.id,
          kind,
          product: account.type === 'CURRENT' ? 'BUSINESS_DEBIT' : 'PLATINUM_DEBIT',
          panLast4: await freshPanLast4(this.prisma, account.customer!.id),
          holderName: `${account.customer!.firstName} ${account.customer!.lastName}`.toUpperCase(),
          ...expiryFor(now),
          accountId,
          activeDebitForAccountId: accountId,
          atmLimitPaise: limits.atm,
          posLimitPaise: limits.pos,
          onlineLimitPaise: limits.online,
          contactlessLimitPaise: limits.contactless,
          issuedAt: now,
        },
       });
       // ADR-0037: the CARD_ISSUED audit row commits with the card.
       await this.audit.write({ customerId: created.customerId, actorType: ActorType.SYSTEM, action: 'CARD_ISSUED', metadata: { cardId: created.id, kind: 'DEBIT', accountId, panLast4: created.panLast4, reason } }, tx);
       return created;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
    if (reason !== 'BACKFILL') {
      await this.notifications.notify(
        card.customerId,
        'CARD_ISSUED',
        `Your ${CARD_PRODUCT_NAMES[card.product]} ••${card.panLast4} is ready`,
        `Linked to ${maskAccount(account.accountNumber)}. Manage it under Cards.`,
      );
    }
    return card;
  }

  /** Bank accounts (of one customer, or all) that are ACTIVE and have no non-blocked debit card. */
  async backfill(customerId?: string): Promise<number> {
    const accounts = await this.prisma.account.findMany({
      where: { ...(customerId ? { customerId } : { customerId: { not: null } }), type: { in: ['SAVINGS', 'CURRENT', 'SALARY'] }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!accounts.length) return 0;
    const covered = new Set(
      (
        await this.prisma.card.findMany({
          where: { activeDebitForAccountId: { in: accounts.map((a) => a.id) } },
          select: { activeDebitForAccountId: true },
        })
      ).map((c) => c.activeDebitForAccountId),
    );
    let issued = 0;
    for (const a of accounts) {
      if (covered.has(a.id)) continue;
      try {
        if (await this.issueDebitFor(a.id, 'BACKFILL')) issued++;
      } catch (e) {
        this.logger.error(`Debit card backfill failed for account ${a.id}`, e as Error);
      }
    }
    return issued;
  }

  /** TD §3.1: a debit card on a CLOSED bank account is blocked (DAMAGED) with no replacement. Guard only. */
  private async blockOnClosedAccounts(customerId: string) {
    const stale = await this.prisma.card.findMany({ where: { customerId, kind: 'DEBIT', status: { not: 'BLOCKED' } } });
    for (const c of stale) {
      const a = await this.prisma.account.findUnique({ where: { id: c.accountId }, select: { status: true } });
      if (a?.status !== 'CLOSED') continue;
      await this.prisma.$transaction(async (tx) => {
        const n = await tx.card.updateMany({
          where: { id: c.id, status: { not: 'BLOCKED' } },
          data: { status: 'BLOCKED', blockReason: 'DAMAGED', blockedAt: this.clock.now(), activeDebitForAccountId: null },
        });
        if (n.count === 1) {
          await this.audit.write({ customerId, actorType: ActorType.SYSTEM, action: 'CARD_BLOCKED', metadata: { cardId: c.id, reason: 'ACCOUNT_CLOSED', replacement: false } }, tx);
        }
      });
    }
  }

  // ---------------------------------------------------------------- read

  async owned(customerId: string, id: string): Promise<Card> {
    const card = await this.prisma.card.findFirst({ where: { id, customerId } });
    if (!card) throw new NotFoundException('Card not found.');
    return card;
  }

  async list(customerId: string, includeBlocked: boolean) {
    await this.backfill(customerId); // self-heal (ADR-0019 §1)
    await this.blockOnClosedAccounts(customerId);
    const cards = await this.prisma.card.findMany({
      where: { customerId, ...(includeBlocked ? {} : { status: { not: 'BLOCKED' } }) },
      orderBy: [{ kind: 'asc' }, { issuedAt: 'asc' }, { id: 'asc' }],
    });
    return Promise.all(cards.map((c) => this.summary(c)));
  }

  async detail(customerId: string, id: string) {
    return this.toDetail(await this.owned(customerId, id));
  }

  /** CREDIT block of CardSummary: ledger balance, limit, latest statement, "to pay", overdue (TD §5.2, §7). */
  async creditInfo(accountId: string) {
    const account = await this.prisma.account.findUniqueOrThrow({ where: { id: accountId } });
    const latest = await this.prisma.cardStatement.findFirst({ where: { creditAccountId: accountId }, orderBy: { periodStart: 'desc' } });
    const outstanding = account.balancePaise < 0n ? -account.balancePaise : 0n;
    let toPay = 0n;
    let overdue = false;
    if (latest) {
      const paid = await this.paidSince(accountId, dateStr(latest.statementDate));
      toPay = toPayPaise(latest.statementBalancePaise, paid);
      overdue = dateStr(latest.dueDate) < this.today() && paid < latest.minimumDuePaise;
    }
    return {
      limitPaise: Number(account.overdraftLimitPaise),
      availablePaise: Number(account.balancePaise + account.overdraftLimitPaise - account.holdPaise),
      outstandingPaise: Number(outstanding),
      toPayPaise: Number(toPay),
      minimumDuePaise: latest ? Number(latest.minimumDuePaise) : null,
      dueDate: latest ? dateStr(latest.dueDate) : null,
      overdue,
      latestStatement: latest,
    };
  }

  /** Σ CARD_BILL credits to the card account with valueDate ≥ istStart(statementDate) (TD §7). */
  async paidSince(accountId: string, statementDate: string): Promise<bigint> {
    const r = await this.prisma.ledgerPosting.aggregate({
      _sum: { amountPaise: true },
      where: { accountId, amountPaise: { gt: 0n }, valueDate: { gte: istDayStart(statementDate) }, journalEntry: { type: 'CARD_BILL' } },
    });
    return r._sum.amountPaise ?? 0n;
  }

  async summary(c: Card) {
    let linkedAccount: { id: string; type: string; accountNumberMasked: string } | null = null;
    let credit: Record<string, unknown> | null = null;
    if (c.kind === 'DEBIT') {
      const a = await this.prisma.account.findUnique({ where: { id: c.accountId } });
      if (a) linkedAccount = { id: a.id, type: a.type, accountNumberMasked: maskAccount(a.accountNumber) };
    } else {
      const { latestStatement: _s, ...info } = await this.creditInfo(c.accountId);
      void _s;
      credit = info;
    }
    return {
      id: c.id,
      kind: c.kind,
      product: c.product,
      productName: CARD_PRODUCT_NAMES[c.product],
      status: c.status,
      panLast4: c.panLast4,
      holderName: c.holderName,
      expiry: `${String(c.expiryMonth).padStart(2, '0')}/${String(c.expiryYear % 100).padStart(2, '0')}`,
      network: 'SANDBOX' as const,
      linkedAccount,
      credit,
    };
  }

  /** Approved spend per channel today (IST) on the card's account — carried across replacement (TD §7). */
  async usageToday(accountId: string, client: Tx | PrismaService = this.prisma): Promise<Limits> {
    const rows = await client.cardTransaction.groupBy({
      by: ['channel'],
      where: { accountId, status: 'APPROVED', businessDate: dateOnly(this.today()) },
      _sum: { amountPaise: true },
    });
    const get = (ch: CardChannel) => rows.find((r) => r.channel === ch)?._sum.amountPaise ?? 0n;
    return { atm: get('ATM'), pos: get('POS'), online: get('ONLINE'), contactless: get('CONTACTLESS') };
  }

  private async creditLimitOf(c: Card): Promise<bigint | null> {
    if (c.kind !== 'CREDIT') return null;
    return (await this.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).overdraftLimitPaise;
  }

  async toDetail(c: Card) {
    const replaced = c.replacesCardId ? await this.prisma.card.findUnique({ where: { id: c.replacesCardId } }) : null;
    return {
      ...(await this.summary(c)),
      issuedAt: c.issuedAt.toISOString(),
      pinSetAt: c.pinSetAt?.toISOString() ?? null,
      replacesCardId: c.replacesCardId,
      replacesCardLast4: replaced?.panLast4 ?? null,
      controls: {
        onlineEnabled: c.onlineEnabled,
        internationalEnabled: c.internationalEnabled,
        contactlessEnabled: c.contactlessEnabled,
        limits: amounts(cardLimits(c)),
        maxLimits: amounts(maxLimits(c.kind, await this.creditLimitOf(c))),
        contactlessPerTxnCapPaise: Number(CONTACTLESS_TXN_CAP_PAISE),
      },
      usageToday: amounts(await this.usageToday(c.accountId)),
    };
  }

  // ---------------------------------------------------------------- lock / unlock / controls

  async setLocked(customerId: string, id: string, locked: boolean) {
    await this.owned(customerId, id);
    const card = await this.prisma.$transaction(async (tx) => {
      const c = await lockCard(tx, id);
      if (c.status !== (locked ? 'ACTIVE' : 'LOCKED')) {
        throw new BankingRuleError('INVALID_STATE', locked ? 'Only an active card can be locked.' : 'This card isn’t locked.');
      }
      const updated = await tx.card.update({ where: { id }, data: { status: locked ? 'LOCKED' : 'ACTIVE' } });
      await this.audit.write({ customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: locked ? 'CARD_LOCKED' : 'CARD_UNLOCKED', metadata: { cardId: id } }, tx);
      return updated;
    });
    const action = locked ? 'CARD_LOCKED' : 'CARD_UNLOCKED';
    await this.notifications.notify(customerId, action, `Card ••${card.panLast4} ${locked ? 'locked' : 'unlocked'}`, locked ? 'Locked by you. Unlock it any time under Cards.' : 'Your card can be used again.');
    return this.toDetail(card);
  }

  async updateControls(customerId: string, id: string, patch: ControlsPatchInput) {
    await this.owned(customerId, id);
    const { before, after } = await this.prisma.$transaction(async (tx) => {
      const c = await lockCard(tx, id);
      if (c.status === 'BLOCKED') throw new BankingRuleError('INVALID_STATE', 'A blocked card can’t be changed.');
      const lim: Partial<Limits> = {};
      const l = patch.limits ?? {};
      if (l.atmPaise !== undefined) lim.atm = BigInt(l.atmPaise);
      if (l.posPaise !== undefined) lim.pos = BigInt(l.posPaise);
      if (l.onlinePaise !== undefined) lim.online = BigInt(l.onlinePaise);
      if (l.contactlessPaise !== undefined) lim.contactless = BigInt(l.contactlessPaise);
      const creditLimit = c.kind === 'CREDIT' ? (await tx.account.findUniqueOrThrow({ where: { id: c.accountId } })).overdraftLimitPaise : null;
      const code = validateLimits(c.kind, lim, maxLimits(c.kind, creditLimit));
      if (code) {
        const msg = {
          ATM_NOT_SUPPORTED: 'Cash withdrawals aren’t available on credit cards.',
          LIMIT_OUT_OF_RANGE: 'That limit is outside the allowed range.',
          LIMIT_STEP: 'Limits are set in steps of ₹1,000.',
        }[code];
        throw new BankingRuleError(code, msg);
      }
      const updated = await tx.card.update({
        where: { id },
        data: {
          onlineEnabled: patch.onlineEnabled ?? undefined,
          internationalEnabled: patch.internationalEnabled ?? undefined,
          contactlessEnabled: patch.contactlessEnabled ?? undefined,
          atmLimitPaise: lim.atm,
          posLimitPaise: lim.pos,
          onlineLimitPaise: lim.online,
          contactlessLimitPaise: lim.contactless,
        },
      });
      const snap = (x: Card) => ({ onlineEnabled: x.onlineEnabled, internationalEnabled: x.internationalEnabled, contactlessEnabled: x.contactlessEnabled, ...amounts(cardLimits(x)) });
      await this.audit.write(
        { customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'CARD_CONTROLS_CHANGED', metadata: { cardId: id, before: snap(c), after: snap(updated) } },
        tx,
      );
      return { before: c, after: updated };
    });
    return this.toDetail(after);
  }

  // ---------------------------------------------------------------- block & replace (ADR-0019 §4)

  async block(customerId: string, id: string, reason: 'LOST' | 'STOLEN' | 'DAMAGED') {
    await this.owned(customerId, id);
    const now = this.clock.now();
    const { old, replacement } = await this.prisma.$transaction(async (tx) => {
      const c = await lockCard(tx, id);
      if (c.status === 'BLOCKED') throw new BankingRuleError('INVALID_STATE', 'This card is already blocked.');
      const old = await tx.card.update({
        where: { id },
        data: { status: 'BLOCKED', blockedAt: now, blockReason: reason, activeDebitForAccountId: null },
      });
      const replacement = await tx.card.create({
        data: {
          customerId,
          kind: c.kind,
          product: c.product,
          panLast4: await freshPanLast4(tx, customerId),
          holderName: c.holderName,
          ...expiryFor(now),
          accountId: c.accountId,
          activeDebitForAccountId: c.kind === 'DEBIT' ? c.accountId : null,
          onlineEnabled: c.onlineEnabled,
          internationalEnabled: c.internationalEnabled,
          contactlessEnabled: c.contactlessEnabled,
          atmLimitPaise: c.atmLimitPaise,
          posLimitPaise: c.posLimitPaise,
          onlineLimitPaise: c.onlineLimitPaise,
          contactlessLimitPaise: c.contactlessLimitPaise,
          issuedAt: now,
          replacesCardId: c.id,
        },
      });
      await this.audit.write({ customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'CARD_BLOCKED', metadata: { cardId: id, reason, replacementCardId: replacement.id } }, tx);
      await this.audit.write(
        {
          customerId,
          actorType: ActorType.SYSTEM,
          action: 'CARD_ISSUED',
          metadata: { cardId: replacement.id, kind: replacement.kind, accountId: replacement.accountId, panLast4: replacement.panLast4, reason: 'REPLACEMENT', replacesCardId: id },
        },
        tx,
      );
      return { old, replacement };
    });
    await this.notifications.notify(
      customerId,
      'CARD_BLOCKED',
      `Card ••${old.panLast4} blocked. New card ••${replacement.panLast4} issued`,
      'Your replacement card has the same controls and limits. Replacement is free.',
    );
    return { blockedCardId: id, replacement: await this.toDetail(replacement) };
  }

  // ---------------------------------------------------------------- history

  async transactions(customerId: string, id: string, page: number, pageSize: number) {
    await this.owned(customerId, id);
    const [rows, total] = await Promise.all([
      this.prisma.cardTransaction.findMany({
        where: { cardId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.cardTransaction.count({ where: { cardId: id } }),
    ]);
    return {
      items: rows.map((t) => ({
        id: t.id,
        date: t.createdAt.toISOString(),
        merchant: t.merchant,
        channel: t.channel,
        international: t.international,
        amountPaise: toNum(t.amountPaise),
        status: t.status,
        declineCode: t.declineCode,
        declineText: t.declineCode ? DECLINE_TEXT_LOOKUP(t.declineCode) : null,
      })),
      total,
    };
  }

  /** TD §5.2 /activity: card transactions on the account (all cards) + CREDIT: non-purchase postings on the card account. */
  async activity(customerId: string, id: string, page: number, pageSize: number) {
    const card = await this.owned(customerId, id);
    const txns = await this.prisma.cardTransaction.findMany({ where: { accountId: card.accountId } });
    const refs = new Map(
      (
        await this.prisma.journalEntry.findMany({
          where: { id: { in: txns.map((t) => t.journalEntryId).filter((x): x is string => !!x) } },
          select: { id: true, reference: true },
        })
      ).map((j) => [j.id, j.reference]),
    );
    type Item = { id: string; date: Date; createdAt: Date; kind: string; description: string; amountPaise: number; reference: string | null; status: string };
    const items: Item[] = txns.map((t) => ({
      id: t.id,
      date: t.createdAt,
      createdAt: t.createdAt,
      kind: t.status === 'APPROVED' ? 'PURCHASE' : 'DECLINED',
      description: t.merchant,
      amountPaise: -Number(t.amountPaise),
      reference: t.journalEntryId ? refs.get(t.journalEntryId) ?? null : null,
      status: t.status,
    }));
    if (card.kind === 'CREDIT') {
      const postings = await this.prisma.ledgerPosting.findMany({
        where: { accountId: card.accountId, journalEntry: { type: { not: 'CARD_PURCHASE' } } },
        include: { journalEntry: true },
      });
      for (const p of postings) {
        const t = p.journalEntry.type;
        items.push({
          id: p.id,
          date: p.valueDate,
          createdAt: p.createdAt,
          kind: t === 'FEE' ? 'FEE' : t === 'CARD_BILL' ? 'PAYMENT' : 'OTHER',
          description: p.narration,
          amountPaise: Number(p.amountPaise),
          reference: p.journalEntry.reference,
          status: 'POSTED',
        });
      }
    }
    items.sort((a, b) => b.date.getTime() - a.date.getTime() || b.createdAt.getTime() - a.createdAt.getTime() || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0));
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize).map(({ createdAt: _c, date, ...rest }) => ({ ...rest, date: date.toISOString() })),
      total: items.length,
    };
  }
}

const DECLINE_TEXT_LOOKUP = (code: string) => DECLINE_TEXT[code] ?? null;
