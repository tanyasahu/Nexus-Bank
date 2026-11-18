import { Injectable, NotFoundException } from '@nestjs/common';
import { Deposit, DepositProduct, DepositStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { toNum } from '../../banking/common/money';
import { parseCsvEnum, parsePaging, parseSort, parseString } from '../common/admin-query';
import { customerIdsMatching, customerRefs, dateOnlyOrNull, dateOnlyStr, fallbackCustomer } from '../common/refs';

/** TD §5.7. */
@Injectable()
export class AdminDepositsService {
  constructor(private readonly prisma: PrismaService) {}

  private async rows(deps: Deposit[]) {
    const [custs, accounts] = await Promise.all([
      customerRefs(this.prisma, deps.map((d) => d.customerId)),
      this.prisma.account.findMany({ where: { id: { in: [...new Set(deps.map((d) => d.linkedAccountId))] } }, select: { id: true, accountNumber: true } }),
    ]);
    const num = new Map(accounts.map((a) => [a.id, a.accountNumber]));
    return deps.map((d) => ({
      id: d.id,
      depositNumber: d.depositNumber,
      customer: custs.get(d.customerId) ?? fallbackCustomer(d.customerId),
      product: d.product,
      payout: d.payout,
      principalPaise: toNum(d.principalPaise)!,
      paidInPaise: toNum(d.paidInPaise)!,
      rateBps: d.rateBps,
      openedOn: dateOnlyStr(d.openedOn),
      maturityDate: dateOnlyStr(d.maturityDate),
      projectedMaturityPaise: toNum(d.projectedMaturityPaise)!,
      status: d.status,
      linkedAccountNumber: num.get(d.linkedAccountId) ?? '',
    }));
  }

  async rowsForCustomer(customerId: string) {
    return this.rows(await this.prisma.deposit.findMany({ where: { customerId }, orderBy: [{ openedOn: 'desc' }, { id: 'asc' }] }));
  }

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['openedOn_desc', 'maturity_asc'] as const);
    const products = parseCsvEnum(q.product, ['REGULAR_FD', 'TAX_SAVER_FD', 'RECURRING'] as const, 'product');
    const statuses = parseCsvEnum(q.status, ['ACTIVE', 'MATURED', 'CLOSED_PREMATURE'] as const, 'status');
    const search = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');
    const base: Prisma.DepositWhereInput = {
      ...(products ? { product: { in: products as DepositProduct[] } } : {}),
      ...(customerId ? { customerId } : {}),
    };
    if (search) {
      const ids = await customerIdsMatching(this.prisma, search);
      base.OR = [{ depositNumber: { contains: search, mode: 'insensitive' } }, ...(ids.length ? [{ customerId: { in: ids } }] : [])];
    }
    const where: Prisma.DepositWhereInput = { ...base, ...(statuses ? { status: { in: statuses as DepositStatus[] } } : {}) };
    const [deps, total, byStatus, active] = await Promise.all([
      this.prisma.deposit.findMany({
        where,
        orderBy: sort === 'maturity_asc' ? [{ maturityDate: 'asc' }, { id: 'asc' }] : [{ openedOn: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.deposit.count({ where }),
      this.prisma.deposit.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.deposit.aggregate({ where: { ...base, status: 'ACTIVE' }, _sum: { principalPaise: true } }),
    ]);
    const n = (s: DepositStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      items: await this.rows(deps),
      total,
      page,
      pageSize,
      counts: {
        total: n('ACTIVE') + n('MATURED') + n('CLOSED_PREMATURE'),
        active: n('ACTIVE'),
        matured: n('MATURED'),
        closedPremature: n('CLOSED_PREMATURE'),
        activePrincipalPaise: toNum(active._sum.principalPaise ?? 0n)!,
      },
    };
  }

  async detail(id: string) {
    const d = await this.prisma.deposit.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Deposit not found.');
    const [[row], inst] = await Promise.all([
      this.rows([d]),
      d.product === 'RECURRING' ? this.prisma.rdInstalment.findMany({ where: { depositId: id }, orderBy: { seq: 'asc' } }) : [],
    ]);
    return {
      ...row,
      tenureMonths: d.tenureMonths,
      tenureExtraDays: d.tenureExtraDays,
      instalmentPaise: toNum(d.instalmentPaise),
      accruedInterestPaise: toNum(d.accruedMilliPaise / 1000n)!,
      interestCreditedPaise: toNum(d.interestCreditedPaise)!,
      interestPaidOutPaise: toNum(d.interestPaidOutPaise)!,
      closedOn: dateOnlyOrNull(d.closedOn),
      closingPayoutPaise: toNum(d.closingPayoutPaise),
      instalments: inst.map((i) => ({ seq: i.seq, dueDate: dateOnlyStr(i.dueDate), amountPaise: toNum(i.amountPaise)!, status: i.status, paidOn: dateOnlyOrNull(i.paidOn) })),
    };
  }
}
