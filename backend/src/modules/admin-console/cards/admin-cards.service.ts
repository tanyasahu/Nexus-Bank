import { Injectable, NotFoundException } from '@nestjs/common';
import { Card, CardKind, CardStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { toNum } from '../../banking/common/money';
import { CARD_PRODUCT_NAMES } from '../../cards-loans-deposits/cards/cards.constants';
import { DECLINE_TEXT } from '../../cards-loans-deposits/cards/card-rules';
import { parseCsvEnum, parsePaging, parseSort, parseString } from '../common/admin-query';
import { customerIdsMatching, customerRefs, dateOnlyStr, fallbackCustomer } from '../common/refs';

const declineText = (code: string | null) =>
  code ? (code === 'ACCOUNT_RESTRICTED' ? 'Card declined: account restricted' : (DECLINE_TEXT[code] ?? null)) : null;

/** TD §5.5. Last four digits only; no PIN, PAN or hash is ever selected into a response. */
@Injectable()
export class AdminCardsService {
  constructor(private readonly prisma: PrismaService) {}

  private async rows(cards: Card[]) {
    const [custs, accounts] = await Promise.all([
      customerRefs(this.prisma, cards.map((c) => c.customerId)),
      this.prisma.account.findMany({ where: { id: { in: [...new Set(cards.map((c) => c.accountId))] } } }),
    ]);
    const acc = new Map(accounts.map((a) => [a.id, a]));
    return cards.map((c) => {
      const a = acc.get(c.accountId);
      return {
        id: c.id,
        customer: custs.get(c.customerId) ?? fallbackCustomer(c.customerId),
        kind: c.kind,
        product: CARD_PRODUCT_NAMES[c.product],
        status: c.status,
        panLast4: c.panLast4,
        expiry: `${String(c.expiryMonth).padStart(2, '0')}/${String(c.expiryYear % 100).padStart(2, '0')}`,
        accountNumber: a?.accountNumber ?? '',
        issuedAt: c.issuedAt.toISOString(),
        blockedAt: c.blockedAt?.toISOString() ?? null,
        blockReason: c.blockReason,
        creditLimitPaise: c.kind === 'CREDIT' && a ? toNum(a.overdraftLimitPaise) : null,
        outstandingPaise: c.kind === 'CREDIT' && a ? toNum(-a.balancePaise) : null,
      };
    });
  }

  async rowsForCustomer(customerId: string) {
    return this.rows(await this.prisma.card.findMany({ where: { customerId }, orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }] }));
  }

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    parseSort(q.sort, ['issuedAt_desc'] as const);
    const kinds = parseCsvEnum(q.kind, ['DEBIT', 'CREDIT'] as const, 'kind');
    const statuses = parseCsvEnum(q.status, ['ACTIVE', 'LOCKED', 'BLOCKED'] as const, 'status');
    const search = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');
    const base: Prisma.CardWhereInput = { ...(customerId ? { customerId } : {}) };
    if (search) {
      const ids = await customerIdsMatching(this.prisma, search);
      base.OR = [{ panLast4: { contains: search } }, ...(ids.length ? [{ customerId: { in: ids } }] : [])];
    }
    const where: Prisma.CardWhereInput = {
      ...base,
      ...(kinds ? { kind: { in: kinds as CardKind[] } } : {}),
      ...(statuses ? { status: { in: statuses as CardStatus[] } } : {}),
    };
    const [cards, total, byStatus, byKind] = await Promise.all([
      this.prisma.card.findMany({ where, orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }], skip, take: pageSize }),
      this.prisma.card.count({ where }),
      this.prisma.card.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.card.groupBy({ by: ['kind'], where: base, _count: { _all: true } }),
    ]);
    const s = (x: CardStatus) => byStatus.find((b) => b.status === x)?._count._all ?? 0;
    const k = (x: CardKind) => byKind.find((b) => b.kind === x)?._count._all ?? 0;
    return {
      items: await this.rows(cards),
      total,
      page,
      pageSize,
      counts: { total: s('ACTIVE') + s('LOCKED') + s('BLOCKED'), active: s('ACTIVE'), locked: s('LOCKED'), blocked: s('BLOCKED'), debit: k('DEBIT'), credit: k('CREDIT') },
    };
  }

  async detail(id: string) {
    const c = await this.prisma.card.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Card not found.');
    const [[row], app, txns, statements] = await Promise.all([
      this.rows([c]),
      c.applicationId ? this.prisma.application.findUnique({ where: { id: c.applicationId }, select: { reference: true } }) : null,
      this.prisma.cardTransaction.findMany({ where: { cardId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20 }),
      c.kind === 'CREDIT' ? this.prisma.cardStatement.findMany({ where: { creditAccountId: c.accountId }, orderBy: { periodStart: 'desc' }, take: 6 }) : [],
    ]);
    return {
      ...row,
      holderName: c.holderName,
      controls: {
        onlineEnabled: c.onlineEnabled,
        internationalEnabled: c.internationalEnabled,
        contactlessEnabled: c.contactlessEnabled,
        atmLimitPaise: toNum(c.atmLimitPaise)!,
        posLimitPaise: toNum(c.posLimitPaise)!,
        onlineLimitPaise: toNum(c.onlineLimitPaise)!,
        contactlessLimitPaise: toNum(c.contactlessLimitPaise)!,
      },
      pinSet: c.pinSetAt !== null,
      replacesCardId: c.replacesCardId,
      applicationReference: app?.reference ?? null,
      recentTransactions: txns.map((t) => ({
        id: t.id,
        createdAt: t.createdAt.toISOString(),
        merchant: t.merchant,
        channel: t.channel,
        amountPaise: toNum(t.amountPaise)!,
        status: t.status,
        declineCode: t.declineCode,
        declineText: declineText(t.declineCode),
        international: t.international,
      })),
      statements: statements.map((s) => ({
        periodStart: dateOnlyStr(s.periodStart),
        periodEnd: dateOnlyStr(s.periodEnd),
        dueDate: dateOnlyStr(s.dueDate),
        statementBalancePaise: toNum(s.statementBalancePaise)!,
        minimumDuePaise: toNum(s.minimumDuePaise)!,
      })),
    };
  }
}
