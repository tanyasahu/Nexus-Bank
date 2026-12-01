import { Injectable, NotFoundException } from '@nestjs/common';
import { Loan, LoanStatus, Prisma, ProductCode } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { istDate, toNum } from '../../banking/common/money';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { LOAN_PRODUCTS, LoanProductCode } from '../../cards-loans-deposits/loans/loan-products';
import { parseBool, parseCsvEnum, parsePaging, parseSort, parseString } from '../common/admin-query';
import { customerIdsMatching, customerRefs, dateOnlyOrNull, dateOnlyStr, fallbackCustomer, sentenceCase } from '../common/refs';
import { agingBuckets, daysPastDue } from './aging';

const FAILURE_TEXT: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Insufficient funds',
  ACCOUNT_CLOSED: 'Account closed',
  ACCOUNT_RESTRICTED: 'Account restricted',
};
const failureText = (code: string | null) => (code ? (FAILURE_TEXT[code] ?? sentenceCase(code)) : null);

interface OverdueInfo {
  dates: string[];
  paise: bigint;
}

/** TD §5.6. */
@Injectable()
export class AdminLoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
  ) {}

  private today() {
    return istDate(this.clock.now());
  }

  private async overdueMap(loanIds?: string[]): Promise<Map<string, OverdueInfo>> {
    const rows = await this.prisma.loanInstalment.findMany({
      where: { status: 'OVERDUE', ...(loanIds ? { loanId: { in: loanIds } } : {}) },
      select: { loanId: true, dueDate: true, emiPaise: true },
    });
    const m = new Map<string, OverdueInfo>();
    for (const r of rows) {
      const e = m.get(r.loanId) ?? { dates: [], paise: 0n };
      e.dates.push(dateOnlyStr(r.dueDate));
      e.paise += r.emiPaise;
      m.set(r.loanId, e);
    }
    return m;
  }

  private async rows(loans: Loan[], overdue?: Map<string, OverdueInfo>) {
    const ids = loans.map((l) => l.id);
    const od = overdue ?? (await this.overdueMap(ids));
    const [custs, nextDue, failed, statuses] = await Promise.all([
      customerRefs(this.prisma, loans.map((l) => l.customerId)),
      this.prisma.loanInstalment.groupBy({ by: ['loanId'], where: { loanId: { in: ids }, status: { in: ['SCHEDULED', 'OVERDUE'] } }, _min: { dueDate: true } }),
      this.prisma.loanRepayment.findMany({
        where: { loanId: { in: ids }, status: 'FAILED' },
        orderBy: [{ attemptedOn: 'desc' }, { createdAt: 'desc' }],
        select: { loanId: true, failureCode: true },
      }),
      this.prisma.customer.findMany({ where: { id: { in: [...new Set(loans.map((l) => l.customerId))] } }, select: { id: true, status: true } }),
    ]);
    const next = new Map(nextDue.map((n) => [n.loanId, n._min.dueDate]));
    const lastFail = new Map<string, string | null>();
    for (const f of failed) if (!lastFail.has(f.loanId)) lastFail.set(f.loanId, f.failureCode);
    const cstat = new Map(statuses.map((s) => [s.id, s.status]));
    const today = this.today();
    return loans.map((l) => {
      const o = od.get(l.id);
      return {
        id: l.id,
        loanNumber: l.loanNumber,
        customer: custs.get(l.customerId) ?? fallbackCustomer(l.customerId),
        productCode: l.productCode,
        productName: LOAN_PRODUCTS[l.productCode as LoanProductCode]?.name ?? l.productCode,
        principalPaise: toNum(l.principalPaise)!,
        outstandingPrincipalPaise: toNum(l.outstandingPrincipalPaise)!,
        rateBps: l.rateBps,
        tenureMonths: l.tenureMonths,
        emiPaise: toNum(l.emiPaise)!,
        status: l.status,
        closeReason: l.closeReason,
        disbursedOn: dateOnlyStr(l.disbursedOn),
        nextDueDate: dateOnlyOrNull(next.get(l.id)),
        overdue: !!o,
        daysPastDue: o ? daysPastDue(today, o.dates) : 0,
        overdueAmountPaise: toNum(o?.paise ?? 0n)!,
        lastFailureReason: o ? failureText(lastFail.get(l.id) ?? null) : null,
        customerStatus: cstat.get(l.customerId)!,
      };
    });
  }

  async rowsForCustomer(customerId: string) {
    return this.rows(await this.prisma.loan.findMany({ where: { customerId }, orderBy: [{ disbursedOn: 'desc' }, { id: 'asc' }] }));
  }

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['disbursedOn_desc', 'outstanding_desc', 'dpd_desc'] as const);
    const statuses = parseCsvEnum(q.status, ['ACTIVE', 'CLOSED'] as const, 'status');
    const codes = parseCsvEnum(q.productCode, ['PL', 'HL', 'VL', 'ED'] as const, 'productCode');
    const overdueOnly = parseBool(q.overdue, 'overdue');
    const search = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');

    const base: Prisma.LoanWhereInput = {
      ...(codes ? { productCode: { in: codes as ProductCode[] } } : {}),
      ...(customerId ? { customerId } : {}),
    };
    if (search) {
      const ids = await customerIdsMatching(this.prisma, search);
      base.OR = [{ loanNumber: { contains: search, mode: 'insensitive' } }, ...(ids.length ? [{ customerId: { in: ids } }] : [])];
    }
    const overdue = await this.overdueMap();
    const where: Prisma.LoanWhereInput = {
      ...base,
      ...(statuses ? { status: { in: statuses as LoanStatus[] } } : {}),
      ...(overdueOnly ? { id: { in: [...overdue.keys()] }, status: 'ACTIVE' } : {}),
    };
    const [total, byStatus, outstanding, overdueInScope] = await Promise.all([
      this.prisma.loan.count({ where }),
      this.prisma.loan.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.loan.aggregate({ where: { ...where, status: 'ACTIVE' }, _sum: { outstandingPrincipalPaise: true } }),
      this.prisma.loan.count({ where: { ...base, status: 'ACTIVE', id: { in: [...overdue.keys()] } } }),
    ]);
    let loans: Loan[];
    if (sort === 'dpd_desc') {
      const all = await this.prisma.loan.findMany({ where, orderBy: [{ id: 'asc' }] });
      const today = this.today();
      const dpd = (l: Loan) => daysPastDue(today, overdue.get(l.id)?.dates ?? []);
      loans = all.sort((a, b) => dpd(b) - dpd(a) || a.id.localeCompare(b.id)).slice(skip, skip + pageSize);
    } else {
      loans = await this.prisma.loan.findMany({
        where,
        orderBy: sort === 'outstanding_desc' ? [{ outstandingPrincipalPaise: 'desc' }, { id: 'asc' }] : [{ disbursedOn: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      });
    }
    const n = (s: LoanStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      items: await this.rows(loans, overdue),
      total,
      page,
      pageSize,
      counts: { total: n('ACTIVE') + n('CLOSED'), active: n('ACTIVE'), closed: n('CLOSED'), overdue: overdueInScope },
      outstandingPrincipalPaise: toNum(outstanding._sum.outstandingPrincipalPaise ?? 0n)!,
    };
  }

  async aging() {
    const od = await this.overdueMap();
    const loans = await this.prisma.loan.findMany({ where: { status: 'ACTIVE', id: { in: [...od.keys()] } }, select: { id: true } });
    const today = this.today();
    const buckets = agingBuckets(loans.map((l) => ({ dpd: daysPastDue(today, od.get(l.id)!.dates), overduePaise: Number(od.get(l.id)!.paise) })));
    return { asOf: today, buckets };
  }

  async detail(id: string) {
    const l = await this.prisma.loan.findUnique({ where: { id } });
    if (!l) throw new NotFoundException('Loan not found.');
    const [[row], app, acct, inst, reps] = await Promise.all([
      this.rows([l]),
      this.prisma.application.findUnique({ where: { id: l.applicationId }, select: { reference: true } }),
      this.prisma.account.findUnique({ where: { id: l.repaymentAccountId }, select: { accountNumber: true } }),
      this.prisma.loanInstalment.findMany({ where: { loanId: id }, orderBy: { seq: 'asc' } }),
      this.prisma.loanRepayment.findMany({ where: { loanId: id }, orderBy: [{ attemptedOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] }),
    ]);
    return {
      ...row,
      applicationId: l.applicationId,
      applicationReference: app?.reference ?? null,
      processingFeePaise: toNum(l.processingFeePaise)!,
      emiDay: l.emiDay,
      repaymentAccountNumber: acct?.accountNumber ?? '',
      instalments: inst.map((i) => ({
        seq: i.seq,
        dueDate: dateOnlyStr(i.dueDate),
        emiPaise: toNum(i.emiPaise)!,
        principalPaise: toNum(i.principalPaise)!,
        interestPaise: toNum(i.interestPaise)!,
        status: i.status,
        paidOn: dateOnlyOrNull(i.paidOn),
      })),
      repayments: reps.map((r) => ({
        id: r.id,
        attemptedOn: dateOnlyStr(r.attemptedOn),
        kind: r.kind,
        amountPaise: toNum(r.amountPaise)!,
        status: r.status,
        failureCode: r.failureCode,
        failureText: failureText(r.failureCode),
      })),
    };
  }
}
