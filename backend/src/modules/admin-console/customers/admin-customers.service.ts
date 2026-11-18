import { Injectable, NotFoundException } from '@nestjs/common';
import { Customer, CustomerStatus, KycStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { bankAccountTypeFilter } from '../../banking/common/account-types';
import { tierFor } from '../../banking/common/banking-rules';
import { toNum } from '../../banking/common/money';
import { AdminAccountsService } from '../accounts/admin-accounts.service';
import { AdminCardsService } from '../cards/admin-cards.service';
import { AdminDepositsService } from '../deposits/admin-deposits.service';
import { AdminLoansService } from '../loans/admin-loans.service';
import { maskMobile, parseBool, parseCsvEnum, parsePaging, parseSort, parseString } from '../common/admin-query';
import { adminRefs, customerSearchWhere } from '../common/refs';
import { readAutoChecks, submittedAtOf, summariseChecks } from '../../customer-identity/kyc-admin/kyc-checks.mapper';

const STATUSES = ['ACTIVE', 'DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED'] as const;
const KYC = ['NOT_STARTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'ADDITIONAL_INFO_REQUESTED', 'APPROVED', 'REJECTED'] as const;

/** TD §5.2 read side. The detail itself is AdminCustomerViewService (shared with the status POST). */
@Injectable()
export class AdminCustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AdminAccountsService,
    private readonly cards: AdminCardsService,
    private readonly loans: AdminLoansService,
    private readonly deposits: AdminDepositsService,
  ) {}

  /** Sum of balancePaise of the ACTIVE bank accounts, the same sum as the detail view and tier (TD §5.2). */
  private async values(ids: string[]): Promise<Map<string, bigint>> {
    if (!ids.length) return new Map();
    const g = await this.prisma.account.groupBy({
      by: ['customerId'],
      where: { customerId: { in: ids }, status: 'ACTIVE', type: bankAccountTypeFilter() },
      _sum: { balancePaise: true },
    });
    return new Map(g.map((r) => [r.customerId!, r._sum.balancePaise ?? 0n]));
  }

  private async lastLogins(ids: string[]): Promise<Map<string, Date>> {
    if (!ids.length) return new Map();
    const g = await this.prisma.auditLogEntry.groupBy({
      by: ['customerId'],
      where: { customerId: { in: ids }, action: 'LOGIN_SUCCESS' },
      _max: { createdAt: true },
    });
    return new Map(g.filter((r) => r._max.createdAt).map((r) => [r.customerId!, r._max.createdAt!]));
  }

  private item(c: Customer, value: bigint, login: Date | undefined) {
    return {
      id: c.id,
      customerNumber: c.customerNumber,
      name: `${c.firstName} ${c.lastName}`.trim(),
      email: c.email,
      mobileMasked: maskMobile(c.mobile),
      tier: c.activated ? tierFor(value) : null,
      relationshipValuePaise: toNum(value)!,
      status: c.status,
      kycStatus: c.kycStatus,
      activated: c.activated,
      createdAt: c.createdAt.toISOString(),
      lastLoginAt: login?.toISOString() ?? null,
    };
  }

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['createdAt_desc', 'name_asc', 'value_desc', 'lastLogin_desc'] as const);
    const statuses = parseCsvEnum(q.status, STATUSES, 'status');
    const kyc = parseCsvEnum(q.kycStatus, KYC, 'kycStatus');
    const activated = parseBool(q.activated, 'activated');
    const search = parseString(q.q, 'q');

    const base: Prisma.CustomerWhereInput = {
      ...(search ? customerSearchWhere(search) : {}),
      ...(kyc ? { kycStatus: { in: kyc as KycStatus[] } } : {}),
      ...(activated !== undefined ? { activated } : {}),
    };
    const where: Prisma.CustomerWhereInput = { ...base, ...(statuses ? { status: { in: statuses as CustomerStatus[] } } : {}) };
    const [total, byStatus] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);

    let customers: Customer[];
    let values: Map<string, bigint>;
    let logins: Map<string, Date>;
    if (sort === 'value_desc' || sort === 'lastLogin_desc') {
      // Sandbox scale: rank the matching customers in memory by a derived value.
      const all = await this.prisma.customer.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
      const ids = all.map((c) => c.id);
      [values, logins] = await Promise.all([this.values(ids), sort === 'lastLogin_desc' ? this.lastLogins(ids) : new Map<string, Date>()]);
      const v = (c: Customer) => values.get(c.id) ?? 0n;
      const l = (c: Customer) => logins.get(c.id)?.getTime() ?? 0;
      all.sort((a, b) => (sort === 'value_desc' ? (v(b) > v(a) ? 1 : v(b) < v(a) ? -1 : 0) : l(b) - l(a)));
      customers = all.slice(skip, skip + pageSize);
      if (sort === 'value_desc') logins = await this.lastLogins(customers.map((c) => c.id));
    } else {
      customers = await this.prisma.customer.findMany({
        where,
        orderBy: sort === 'name_asc' ? [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      });
      const ids = customers.map((c) => c.id);
      [values, logins] = await Promise.all([this.values(ids), this.lastLogins(ids)]);
    }
    const n = (s: CustomerStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      items: customers.map((c) => this.item(c, values.get(c.id) ?? 0n, logins.get(c.id))),
      total,
      page,
      pageSize,
      counts: {
        total: STATUSES.reduce((s, x) => s + n(x), 0),
        active: n('ACTIVE'),
        debitFrozen: n('DEBIT_FROZEN'),
        totalFrozen: n('TOTAL_FROZEN'),
        closed: n('CLOSED'),
      },
    };
  }

  private async exists(id: string) {
    if (!(await this.prisma.customer.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Customer not found.');
  }

  async holdings(id: string) {
    await this.exists(id);
    const [accounts, cards, loans, deposits] = await Promise.all([
      this.accounts.rowsForCustomer(id),
      this.cards.rowsForCustomer(id),
      this.loans.rowsForCustomer(id),
      this.deposits.rowsForCustomer(id),
    ]);
    return { accounts, cards, loans, deposits };
  }

  async kyc(id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, select: { kycStatus: true } });
    if (!c) throw new NotFoundException('Customer not found.');
    const subs = await this.prisma.kycSubmission.findMany({
      where: { customerId: id, status: { not: 'IN_PROGRESS' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const admins = await adminRefs(this.prisma, subs.map((s) => s.reviewedBy));
    return {
      kycStatus: c.kycStatus,
      submissions: subs.map((s) => ({
        id: s.id,
        status: s.status,
        submittedAt: submittedAtOf(s).toISOString(),
        reviewedAt: s.reviewedAt?.toISOString() ?? null,
        reviewedBy: s.reviewedBy ? (admins.get(s.reviewedBy) ?? { id: s.reviewedBy, name: s.reviewedBy }) : null,
        reviewerNote: s.reviewerNote,
        autoChecks: summariseChecks(readAutoChecks(s.autoChecks)),
      })),
    };
  }
}
