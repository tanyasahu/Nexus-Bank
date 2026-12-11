import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { bankAccountTypeFilter } from '../../banking/common/account-types';
import { istDate, toNum } from '../../banking/common/money';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { daysPastDue } from '../loans/aging';
import { failureLabel } from '../payments/failure-labels';
import { customerRefs, fallbackCustomer } from '../common/refs';
import { istStart, lastMonths, lastNDates, METHOD_GROUPS, MethodGroup, methodGroup, monthWindow, successRatePct } from './dashboard-calc';

const OPEN = ['SUBMITTED', 'UNDER_REVIEW'] as const;
const VOLUME_STATUSES = ['SUCCESS', 'PROCESSING'] as const;
const can = (a: AdminContext, p: string) => a.permissions.includes(p);
const n = (v: bigint | null | undefined) => toNum(v ?? 0n)!;

/** ADR-0033 / TD §5.1: every figure is computed from the database on request. */
@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
  ) {}

  async navCounts(admin: AdminContext) {
    const [kyc, loans, cards] = await Promise.all([
      can(admin, 'kyc.review') ? this.prisma.kycSubmission.count({ where: { status: 'PENDING_REVIEW' } }) : null,
      can(admin, 'loans.approve') ? this.prisma.application.count({ where: { type: 'LOAN', status: { in: [...OPEN] } } }) : null,
      can(admin, 'cards.approve') ? this.prisma.application.count({ where: { type: 'CREDIT_CARD', status: { in: [...OPEN] } } }) : null,
    ]);
    return { kycPending: kyc, loanApplications: loans, cardApplications: cards };
  }

  private async overdue() {
    const rows = await this.prisma.loanInstalment.findMany({
      where: { status: 'OVERDUE' },
      select: { loanId: true, dueDate: true },
    });
    const active = new Set(
      (await this.prisma.loan.findMany({ where: { status: 'ACTIVE', id: { in: [...new Set(rows.map((r) => r.loanId))] } }, select: { id: true } })).map((l) => l.id),
    );
    return rows.filter((r) => active.has(r.loanId));
  }

  async get(admin: AdminContext) {
    const now = this.clock.now();
    const today = istDate(now);
    const todayStart = istStart(today);
    const tomorrowStart = new Date(todayStart.getTime() + 24 * 3600_000);
    const days = lastNDates(today, 7);
    const windowStart = istStart(days[0]);
    const seeCustomers = can(admin, 'customers.view');
    const seeAccounts = can(admin, 'accounts.view');
    const seeLoans = can(admin, 'loans.view');
    const seeTxn = can(admin, 'transactions.view');
    const seeKyc = can(admin, 'kyc.review');
    const seeLoanApps = can(admin, 'loans.approve');
    const seeCardApps = can(admin, 'cards.approve');

    const customers = seeCustomers
      ? await (async () => {
          const [total, activated, newLast7Days, g] = await Promise.all([
            this.prisma.customer.count(),
            this.prisma.customer.count({ where: { activated: true } }),
            this.prisma.customer.count({ where: { createdAt: { gte: windowStart } } }),
            this.prisma.customer.groupBy({ by: ['status'], _count: { _all: true } }),
          ]);
          const c = (s: string) => g.find((x) => x.status === s)?._count._all ?? 0;
          return { total, activated, newLast7Days, debitFrozen: c('DEBIT_FROZEN'), totalFrozen: c('TOTAL_FROZEN'), closed: c('CLOSED') };
        })()
      : null;

    const deposits = seeAccounts
      ? await (async () => {
          const [bankCount, money, term] = await Promise.all([
            this.prisma.account.count({ where: { status: 'ACTIVE', customerId: { not: null }, type: bankAccountTypeFilter() } }),
            this.prisma.account.aggregate({
              _sum: { balancePaise: true },
              where: { status: 'ACTIVE', customerId: { not: null }, type: { in: ['SAVINGS', 'CURRENT', 'SALARY', 'DEPOSIT'] } },
            }),
            this.prisma.account.aggregate({ _sum: { balancePaise: true }, where: { status: 'ACTIVE', customerId: { not: null }, type: 'DEPOSIT' } }),
          ]);
          return { activeBankAccounts: bankCount, totalDepositsPaise: n(money._sum.balancePaise), termDepositsPaise: n(term._sum.balancePaise) };
        })()
      : null;

    const overdueRows = seeLoans ? await this.overdue() : [];
    const loans = seeLoans
      ? await (async () => {
          const [activeLoans, out] = await Promise.all([
            this.prisma.loan.count({ where: { status: 'ACTIVE' } }),
            this.prisma.loan.aggregate({ _sum: { outstandingPrincipalPaise: true }, where: { status: 'ACTIVE' } }),
          ]);
          return { activeLoans, outstandingPrincipalPaise: n(out._sum.outstandingPrincipalPaise), overdueLoans: new Set(overdueRows.map((r) => r.loanId)).size };
        })()
      : null;

    let payments: unknown = null;
    let charts: Record<string, unknown> = {
      paymentVolume: null,
      successByMethod: null,
      newCustomers: null,
      income: null,
      failedByReason: null,
      recentFailed: null,
    };
    if (seeTxn) {
      const todays = await this.prisma.payment.findMany({
        where: { createdAt: { gte: todayStart, lt: tomorrowStart } },
        select: { status: true, amountPaise: true },
      });
      const succeededToday = todays.filter((p) => p.status === 'SUCCESS').length;
      const failedToday = todays.filter((p) => p.status === 'FAILED').length;
      payments = {
        todayCount: todays.length,
        todayValuePaise: todays.filter((p) => (VOLUME_STATUSES as readonly string[]).includes(p.status)).reduce((s, p) => s + Number(p.amountPaise), 0),
        succeededToday,
        failedToday,
        successRatePct: successRatePct(succeededToday, failedToday),
      };

      const week = await this.prisma.payment.findMany({
        where: { createdAt: { gte: windowStart, lt: tomorrowStart } },
        select: { status: true, mode: true, amountPaise: true, createdAt: true, failureCode: true },
      });
      const vol = new Map<MethodGroup, number[]>(METHOD_GROUPS.map((g) => [g, days.map(() => 0)]));
      const agg = new Map<MethodGroup, { success: number; failed: number; count: number; value: number }>(
        METHOD_GROUPS.map((g) => [g, { success: 0, failed: 0, count: 0, value: 0 }]),
      );
      const reasons = new Map<string, number>();
      for (const p of week) {
        const g = methodGroup(p.mode);
        const amt = Number(p.amountPaise);
        if (p.status === 'SUCCESS' || p.status === 'PROCESSING') {
          const i = days.indexOf(istDate(p.createdAt));
          if (i >= 0) vol.get(g)![i] += amt;
        }
        if (p.status !== 'AWAITING_OTP' && p.status !== 'AWAITING_PIN') {
          const a = agg.get(g)!;
          a.count += 1;
          a.value += amt;
          if (p.status === 'SUCCESS') a.success += 1;
          if (p.status === 'FAILED') a.failed += 1;
        }
        if (p.status === 'FAILED') {
          const label = failureLabel(p.failureCode) ?? 'Unknown reason';
          reasons.set(label, (reasons.get(label) ?? 0) + 1);
        }
      }
      const failed = await this.prisma.payment.findMany({
        where: { status: 'FAILED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
      });
      const custs = await customerRefs(this.prisma, failed.map((f) => f.customerId));

      const month = today.slice(0, 7);
      const w = monthWindow(month);
      const incomeFor = async (code: string) =>
        n(
          (
            await this.prisma.ledgerPosting.aggregate({
              _sum: { amountPaise: true },
              where: { amountPaise: { gt: 0 }, valueDate: { gte: w.gte, lt: w.lt }, account: { systemCode: code } },
            })
          )._sum.amountPaise,
        );
      const [fees, interest] = await Promise.all([incomeFor(SYSTEM.FEES), incomeFor(SYSTEM.LOAN_INTEREST)]);

      charts = {
        ...charts,
        paymentVolume: { days, series: METHOD_GROUPS.map((m) => ({ method: m, valuePaise: vol.get(m)! })) },
        successByMethod: METHOD_GROUPS.map((m) => {
          const a = agg.get(m)!;
          return { method: m, successRatePct: successRatePct(a.success, a.failed), count: a.count, valuePaise: a.value };
        }),
        income: { month, feesPaise: fees, loanInterestPaise: interest, totalPaise: fees + interest },
        failedByReason: [...reasons.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
        recentFailed: failed.map((f) => ({
          id: f.id,
          reference: f.reference,
          createdAt: f.createdAt.toISOString(),
          customer: custs.get(f.customerId) ?? fallbackCustomer(f.customerId),
          method: f.mode,
          failureCode: f.failureCode,
          reason: failureLabel(f.failureCode),
          amountPaise: Number(f.amountPaise),
        })),
      };
    }
    if (seeCustomers) {
      const months = lastMonths(today, 6);
      const first = monthWindow(months[0].month).gte;
      const rows = await this.prisma.customer.findMany({ where: { createdAt: { gte: first } }, select: { createdAt: true } });
      const counts = new Map<string, number>();
      for (const r of rows) {
        const m = istDate(r.createdAt).slice(0, 7);
        counts.set(m, (counts.get(m) ?? 0) + 1);
      }
      charts.newCustomers = { months: months.map((m) => ({ month: m.month, count: counts.get(m.month) ?? 0, partial: m.partial })) };
    }

    let kyc: { pendingReview: number; additionalInfo: number; oldestPendingHours: number | null } | null = null;
    if (seeKyc) {
      const [pending, info, oldest] = await Promise.all([
        this.prisma.kycSubmission.count({ where: { status: 'PENDING_REVIEW' } }),
        this.prisma.kycSubmission.count({ where: { status: 'ADDITIONAL_INFO_REQUESTED' } }),
        this.prisma.kycSubmission.findFirst({ where: { status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } }),
      ]);
      kyc = {
        pendingReview: pending,
        additionalInfo: info,
        oldestPendingHours: oldest ? Math.max(0, Math.floor((now.getTime() - oldest.updatedAt.getTime()) / 3_600_000)) : null,
      };
    }

    const appCounts = async (type: 'LOAN' | 'CREDIT_CARD') => {
      const [submitted, underReview, req] = await Promise.all([
        this.prisma.application.count({ where: { type, status: 'SUBMITTED' } }),
        this.prisma.application.count({ where: { type, status: 'UNDER_REVIEW' } }),
        this.prisma.application.aggregate({ _sum: { amountPaise: true }, where: { type, status: { in: [...OPEN] } } }),
      ]);
      return { open: submitted + underReview, submitted, underReview, requestedPaise: n(req._sum.amountPaise) };
    };
    const loanApps = seeLoanApps ? await appCounts('LOAN') : null;
    const cardAppsFull = seeCardApps ? await appCounts('CREDIT_CARD') : null;
    const applications =
      loanApps || cardAppsFull
        ? {
            loans: loanApps,
            cards: cardAppsFull ? { open: cardAppsFull.open, submitted: cardAppsFull.submitted, underReview: cardAppsFull.underReview } : null,
          }
        : null;

    const admins = can(admin, 'users.manage')
      ? await (async () => {
          const g = await this.prisma.adminUser.groupBy({ by: ['status'], _count: { _all: true } });
          const c = (s: string) => g.find((x) => x.status === s)?._count._all ?? 0;
          return { active: c('ACTIVE'), suspended: c('SUSPENDED') };
        })()
      : null;

    const workQueues: Array<{ key: string; name: string; count: number; subline: string; href: string }> = [];
    if (kyc) {
      workQueues.push({
        key: 'KYC',
        name: 'KYC verification',
        count: kyc.pendingReview,
        subline: kyc.oldestPendingHours === null ? 'Nothing waiting' : `oldest waiting ${kyc.oldestPendingHours} h`,
        href: '/admin/kyc',
      });
    }
    if (loanApps) workQueues.push({ key: 'LOAN_APPLICATIONS', name: 'Loan applications', count: loanApps.open, subline: `${loanApps.underReview} under review`, href: '/admin/loans?tab=applications' });
    if (cardAppsFull) workQueues.push({ key: 'CARD_APPLICATIONS', name: 'Card applications', count: cardAppsFull.open, subline: `${cardAppsFull.underReview} under review`, href: '/admin/cards?tab=applications' });
    if (seeLoans) {
      const loanCount = new Set(overdueRows.map((r) => r.loanId)).size;
      const oldest = overdueRows.length ? daysPastDue(today, overdueRows.map((r) => r.dueDate.toISOString().slice(0, 10))) : null;
      workQueues.push({
        key: 'OVERDUE_EMIS',
        name: 'Overdue EMIs',
        count: loanCount,
        subline: oldest === null ? 'None overdue' : `oldest ${oldest} days past due`,
        href: '/admin/loans?tab=overdue',
      });
    }

    return {
      generatedAt: now.toISOString(),
      businessDate: today,
      customers,
      deposits,
      loans,
      payments,
      kyc,
      applications,
      admins,
      charts,
      workQueues,
    };
  }
}

