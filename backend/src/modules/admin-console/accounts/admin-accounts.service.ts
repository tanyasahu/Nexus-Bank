import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { BANK_ACCOUNT_TYPES, bankAccountTypeFilter } from '../../banking/common/account-types';
import { toNum } from '../../banking/common/money';
import { parseCsvEnum, parseDateRange, parsePaging, parseSort, parseString, rangeFilter } from '../common/admin-query';
import { CustomerRef, customerNameWhere, customerRef } from '../common/refs';

type AccountWithCustomer = Prisma.AccountGetPayload<{ include: { customer: true } }>;

export const accountRow = (a: AccountWithCustomer) => ({
  id: a.id,
  accountNumber: a.accountNumber,
  customer: (a.customer ? customerRef(a.customer) : null) as CustomerRef | null,
  type: a.type as 'SAVINGS' | 'CURRENT' | 'SALARY',
  status: a.status,
  isPrimary: a.isPrimary,
  balancePaise: toNum(a.balancePaise)!,
  availablePaise: toNum(a.balancePaise + a.overdraftLimitPaise - a.holdPaise)!,
  holdPaise: toNum(a.holdPaise)!,
  overdraftLimitPaise: toNum(a.overdraftLimitPaise)!,
  openedAt: a.openedAt.toISOString(),
});

/** TD §5.3. Bank accounts only (SYSTEM, CREDIT_CARD and DEPOSIT ledger accounts answer 404). */
@Injectable()
export class AdminAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['openedAt_desc', 'balance_desc'] as const);
    const types = parseCsvEnum(q.type, BANK_ACCOUNT_TYPES, 'type');
    const statuses = parseCsvEnum(q.status, ['ACTIVE', 'CLOSED'] as const, 'status');
    const search = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');

    const base: Prisma.AccountWhereInput = {
      type: types ? { in: types as AccountType[] } : bankAccountTypeFilter(),
      ...(customerId ? { customerId } : {}),
      ...(search
        ? { OR: [{ accountNumber: { contains: search, mode: 'insensitive' } }, { customer: customerNameWhere(search) }] }
        : {}),
    };
    const where: Prisma.AccountWhereInput = { ...base, ...(statuses ? { status: { in: statuses as AccountStatus[] } } : {}) };
    const [rows, total, byStatus, sum] = await Promise.all([
      this.prisma.account.findMany({
        where,
        include: { customer: true },
        orderBy: sort === 'balance_desc' ? [{ balancePaise: 'desc' }, { id: 'asc' }] : [{ openedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.account.count({ where }),
      this.prisma.account.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.account.aggregate({ where: base, _sum: { balancePaise: true } }),
    ]);
    const n = (s: AccountStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      items: rows.map(accountRow),
      total,
      page,
      pageSize,
      counts: { total: n('ACTIVE') + n('CLOSED'), active: n('ACTIVE'), closed: n('CLOSED'), totalBalancePaise: toNum(sum._sum.balancePaise ?? 0n)! },
    };
  }

  async rowsForCustomer(customerId: string) {
    const rows = await this.prisma.account.findMany({
      where: { customerId, type: bankAccountTypeFilter() },
      include: { customer: true },
      orderBy: [{ openedAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(accountRow);
  }

  private async bankAccount(id: string) {
    const a = await this.prisma.account.findFirst({ where: { id, type: bankAccountTypeFilter() }, include: { customer: true } });
    if (!a) throw new NotFoundException('Account not found.');
    return a;
  }

  async detail(id: string) {
    const a = await this.bankAccount(id);
    return {
      ...accountRow(a),
      ifsc: a.ifsc,
      branch: a.branch,
      interestRateBps: a.interestRateBps,
      customerStatus: a.customer!.status,
    };
  }

  async postings(id: string, q: Record<string, unknown>) {
    await this.bankAccount(id);
    const { page, pageSize, skip } = parsePaging(q, 25);
    const type = parseCsvEnum(q.type, ['all', 'credit', 'debit'] as const, 'type')?.[0] ?? 'all';
    const range = rangeFilter(parseDateRange(q.from, q.to));
    const where: Prisma.LedgerPostingWhereInput = {
      accountId: id,
      ...(range ? { valueDate: range } : {}),
      ...(type === 'credit' ? { amountPaise: { gt: 0 } } : type === 'debit' ? { amountPaise: { lt: 0 } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.ledgerPosting.findMany({
        where,
        include: { journalEntry: true },
        orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.ledgerPosting.count({ where }),
    ]);
    return {
      items: rows.map((p) => ({
        id: p.id,
        journalEntryId: p.journalEntryId,
        reference: p.journalEntry.reference,
        journalType: p.journalEntry.type,
        valueDate: p.valueDate.toISOString(),
        createdAt: p.createdAt.toISOString(),
        description: p.journalEntry.description,
        narration: p.narration,
        amountPaise: toNum(p.amountPaise)!,
        balanceAfterPaise: toNum(p.balanceAfterPaise)!,
      })),
      total,
      page,
      pageSize,
    };
  }
}
