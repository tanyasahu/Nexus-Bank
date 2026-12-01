import { Injectable, NotFoundException } from '@nestjs/common';
import { JournalType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { toNum } from '../../banking/common/money';
import { parseCsvEnum, parseDateRange, parsePaging, parseSort, parseString, rangeFilter } from '../common/admin-query';
import { CustomerRef, customerRef } from '../common/refs';

const JOURNAL_TYPES = Object.values(JournalType) as JournalType[];

type JournalWithPostings = Prisma.JournalEntryGetPayload<{ include: { postings: { include: { account: { include: { customer: true } } } } } }>;

const INCLUDE = { postings: { include: { account: { include: { customer: true } } }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } };

function rowOf(j: JournalWithPostings) {
  let positive = 0n;
  let sum = 0n;
  const owners = new Map<string, CustomerRef>();
  for (const p of j.postings) {
    sum += p.amountPaise;
    if (p.amountPaise > 0n) positive += p.amountPaise;
    const c = p.account.customer;
    if (c && !owners.has(c.id)) owners.set(c.id, customerRef(c));
  }
  return {
    id: j.id,
    reference: j.reference,
    type: j.type,
    description: j.description,
    category: j.category,
    valueDate: j.valueDate.toISOString(),
    createdAt: j.createdAt.toISOString(),
    amountPaise: toNum(positive)!,
    postingCount: j.postings.length,
    customers: [...owners.values()].slice(0, 3),
    balanced: sum === 0n,
    sumPaise: toNum(sum)!,
  };
}

/** TD §5.4 ledger (journal entries). Read-only. */
@Injectable()
export class AdminLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['createdAt_desc', 'amount_desc'] as const);
    const types = parseCsvEnum(q.type, JOURNAL_TYPES, 'type');
    const range = rangeFilter(parseDateRange(q.from, q.to));
    const search = parseString(q.q, 'q');
    const accountId = parseString(q.accountId, 'accountId');
    const customerId = parseString(q.customerId, 'customerId');

    const and: Prisma.JournalEntryWhereInput[] = [];
    if (search) {
      and.push({
        OR: [
          { reference: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
          { postings: { some: { account: { accountNumber: { contains: search, mode: 'insensitive' } } } } },
        ],
      });
    }
    if (accountId) and.push({ postings: { some: { accountId } } });
    if (customerId) and.push({ postings: { some: { account: { customerId } } } });
    const where: Prisma.JournalEntryWhereInput = {
      ...(types ? { type: { in: types } } : {}),
      ...(range ? { valueDate: range } : {}),
      ...(and.length ? { AND: and } : {}),
    };

    const total = await this.prisma.journalEntry.count({ where });
    let ids: string[];
    if (sort === 'amount_desc') {
      // Sandbox scale: rank by the sum of positive postings in memory.
      const g = await this.prisma.ledgerPosting.groupBy({
        by: ['journalEntryId'],
        where: { amountPaise: { gt: 0 }, journalEntry: where },
        _sum: { amountPaise: true },
      });
      const ranked = g.sort((a, b) => Number((b._sum.amountPaise ?? 0n) - (a._sum.amountPaise ?? 0n)) || a.journalEntryId.localeCompare(b.journalEntryId));
      ids = ranked.slice(skip, skip + pageSize).map((r) => r.journalEntryId);
    } else {
      ids = (
        await this.prisma.journalEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: pageSize, select: { id: true } })
      ).map((j) => j.id);
    }
    const rows = ids.length ? await this.prisma.journalEntry.findMany({ where: { id: { in: ids } }, include: INCLUDE }) : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = ids
      .map((id) => byId.get(id))
      .filter((j): j is JournalWithPostings => !!j)
      .map((j) => {
        const { sumPaise: _s, ...row } = rowOf(j);
        void _s;
        return row;
      });
    return { items, total, page, pageSize };
  }

  async detail(id: string) {
    const j = await this.prisma.journalEntry.findUnique({ where: { id }, include: INCLUDE });
    if (!j) throw new NotFoundException('Journal entry not found.');
    const payment = await this.prisma.payment.findFirst({ where: { journalEntryId: id }, select: { id: true, reference: true } });
    const row = rowOf(j);
    return {
      ...row,
      payment,
      postings: j.postings.map((p) => ({
        id: p.id,
        account: {
          id: p.account.id,
          label: p.account.systemCode ?? p.account.accountNumber,
          type: p.account.type,
          systemCode: p.account.systemCode,
          customer: p.account.customer ? customerRef(p.account.customer) : null,
        },
        amountPaise: toNum(p.amountPaise)!,
        balanceAfterPaise: toNum(p.balanceAfterPaise)!,
        narration: p.narration,
      })),
    };
  }
}
