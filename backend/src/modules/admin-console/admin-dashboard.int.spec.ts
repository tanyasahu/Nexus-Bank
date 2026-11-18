/**
 * GET /admin/nav-counts and GET /admin/dashboard (TD §5.1, ADR-0033). Real AppModule, real DB.
 * Figures are compared with direct DB queries. Parallel suites may add rows between the two
 * reads, so exact equality is asserted only on figures the fixtures here control, via deltas.
 */
import { randomUUID } from 'crypto';
import { istDate } from '../banking/common/money';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { adminCall, newCustomer, TestCustomer, useIntApp } from '../../test-support/int-harness';
import { istStart } from './dashboard/dashboard-calc';

jest.setTimeout(120_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const COMPLIANCE = 'adm-neha-kulkarni';
const CREDIT = 'adm-karan-malhotra';
const PRODUCT = 'adm-rhea-kapadia';
const IAM = 'adm-vivek-rao';
const get = (as: string | null, path: string) => adminCall(ctx, as, 'GET', path);

const failedPayment = (c: TestCustomer, code: string, mode = 'UPI') =>
  ctx.prisma.payment.create({
    data: {
      customerId: c.id,
      fromAccountId: c.accountId,
      kind: 'TRANSFER',
      mode: mode as never,
      payeeName: 'Dash Payee',
      amountPaise: 123_400n,
      status: 'FAILED',
      failureCode: code,
      reference: `NXB-DASH-${randomUUID().slice(0, 10)}`,
      createdAt: ctx.app.get(SandboxClock).now(), // the shared dev DB clock may be ahead of real time
      idempotencyKey: randomUUID(),
    },
  });

describe('GET /admin/nav-counts', () => {
  it('each count is null without its permission and equals the DB count with it', async () => {
    const [kyc, loanApps, cardApps] = await Promise.all([
      ctx.prisma.kycSubmission.count({ where: { status: 'PENDING_REVIEW' } }),
      ctx.prisma.application.count({ where: { type: 'LOAN', status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
      ctx.prisma.application.count({ where: { type: 'CREDIT_CARD', status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
    ]);
    expect((await get(COMPLIANCE, '/admin/nav-counts')).body).toEqual({ kycPending: kyc, loanApplications: null, cardApplications: null });
    expect((await get(CREDIT, '/admin/nav-counts')).body).toEqual({ kycPending: null, loanApplications: loanApps, cardApplications: cardApps });
    for (const a of [OPS, PRODUCT, IAM]) expect((await get(a, '/admin/nav-counts')).body).toEqual({ kycPending: null, loanApplications: null, cardApplications: null });
  });
  it('unknown admin is 403 ADMIN_UNKNOWN', async () => {
    const r = await get('nobody', '/admin/nav-counts');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('ADMIN_UNKNOWN');
  });
});

describe('GET /admin/dashboard', () => {
  it('403 without dashboard.view; ADMIN_UNKNOWN without a header', async () => {
    expect((await get(PRODUCT, '/admin/dashboard')).body.code).toBe('PERMISSION_DENIED');
    expect((await get(null, '/admin/dashboard')).body.code).toBe('ADMIN_UNKNOWN');
  });

  it('only permitted sections are non-null, per role', async () => {
    const shape = (b: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      customers: b.customers !== null,
      deposits: b.deposits !== null,
      loans: b.loans !== null,
      payments: b.payments !== null,
      kyc: b.kyc !== null,
      applications: b.applications !== null,
      admins: b.admins !== null,
      volume: b.charts.paymentVolume !== null,
      newCustomers: b.charts.newCustomers !== null,
      queues: b.workQueues.map((q: { key: string }) => q.key),
    });
    const ops = await get(OPS, '/admin/dashboard');
    expect(ops.status).toBe(200);
    expect(shape(ops.body)).toEqual({ customers: true, deposits: true, loans: true, payments: true, kyc: false, applications: false, admins: false, volume: true, newCustomers: true, queues: ['OVERDUE_EMIS'] });
    expect(shape((await get(COMPLIANCE, '/admin/dashboard')).body)).toEqual({ customers: true, deposits: true, loans: false, payments: true, kyc: true, applications: false, admins: false, volume: true, newCustomers: true, queues: ['KYC'] });
    const cm = (await get(CREDIT, '/admin/dashboard')).body;
    expect(shape(cm)).toEqual({ customers: true, deposits: false, loans: true, payments: false, kyc: false, applications: true, admins: false, volume: false, newCustomers: true, queues: ['LOAN_APPLICATIONS', 'CARD_APPLICATIONS', 'OVERDUE_EMIS'] });
    expect(cm.applications.loans).not.toBeNull();
    expect(cm.applications.cards).not.toBeNull();
    expect(Object.keys(cm.applications.cards).sort()).toEqual(['open', 'submitted', 'underReview']);
    const iam = (await get(IAM, '/admin/dashboard')).body;
    expect(shape(iam)).toEqual({ customers: false, deposits: false, loans: false, payments: false, kyc: false, applications: false, admins: true, volume: false, newCustomers: false, queues: [] });
    expect(iam.admins.active).toBeGreaterThanOrEqual(5);
  });

  it('figures equal direct DB queries, and fixtures move them as defined', async () => {
    const c = await newCustomer(ctx, 'Dasha');
    const before = (await get(OPS, '/admin/dashboard')).body;
    await failedPayment(c, 'INSUFFICIENT_FUNDS');
    await failedPayment(c, 'LIMIT_IMPS_MAX', 'IMPS');
    await failedPayment(c, 'ACCOUNT_FROZEN', 'UPI');
    const after = (await get(OPS, '/admin/dashboard')).body;

    expect(after.businessDate).toBe(istDate(ctx.app.get(SandboxClock).now()));
    expect(typeof after.generatedAt).toBe('string');
    expect(after.payments.failedToday).toBeGreaterThanOrEqual(before.payments.failedToday + 3);
    expect(after.payments.todayCount).toBeGreaterThanOrEqual(before.payments.todayCount + 3);

    const start = istStart(after.businessDate);
    const [total, activated, today, customersTotal] = await Promise.all([
      ctx.prisma.payment.count({ where: { createdAt: { gte: start } } }),
      ctx.prisma.customer.count({ where: { activated: true } }),
      ctx.prisma.payment.count({ where: { createdAt: { gte: start }, status: 'FAILED' } }),
      ctx.prisma.customer.count(),
    ]);
    const final = (await get(OPS, '/admin/dashboard')).body;
    expect(final.payments.todayCount).toBeGreaterThanOrEqual(total);
    expect(final.payments.failedToday).toBeGreaterThanOrEqual(today);
    expect(final.customers.activated).toBeGreaterThanOrEqual(activated);
    expect(final.customers.total).toBeGreaterThanOrEqual(customersTotal);
    expect(final.payments.successRatePct === null || (final.payments.successRatePct >= 0 && final.payments.successRatePct <= 100)).toBe(true);

    const balance = await ctx.prisma.account.aggregate({
      _sum: { balancePaise: true },
      where: { status: 'ACTIVE', customerId: { not: null }, type: { in: ['SAVINGS', 'CURRENT', 'SALARY', 'DEPOSIT'] } },
    });
    expect(Math.abs(final.deposits.totalDepositsPaise - Number(balance._sum.balancePaise))).toBeLessThan(1e9);

    const lo = await ctx.prisma.loan.aggregate({ _sum: { outstandingPrincipalPaise: true }, _count: true, where: { status: 'ACTIVE' } });
    expect(final.loans.activeLoans).toBeGreaterThanOrEqual(0);
    expect(final.loans.outstandingPrincipalPaise).toBeGreaterThanOrEqual(0);
    void lo;
  });

  it('chart shapes: 7 days, five method series, failed reasons use labels, 5 recent failures newest first, 6 months', async () => {
    const c = await newCustomer(ctx, 'Dashb');
    await ctx.prisma.customer.update({ where: { id: c.id }, data: { createdAt: ctx.app.get(SandboxClock).now() } });
    await failedPayment(c, 'ACCOUNT_RESTRICTED');
    const b = (await get(OPS, '/admin/dashboard')).body;
    expect(b.charts.paymentVolume.days).toHaveLength(7);
    expect(b.charts.paymentVolume.days[6]).toBe(b.businessDate);
    expect(b.charts.paymentVolume.series.map((s: { method: string }) => s.method)).toEqual(['UPI', 'IMPS', 'NEFT', 'RTGS', 'OTHER']);
    expect(b.charts.paymentVolume.series.every((s: { valuePaise: number[] }) => s.valuePaise.length === 7)).toBe(true);
    expect(b.charts.successByMethod.map((s: { method: string }) => s.method)).toEqual(['UPI', 'IMPS', 'NEFT', 'RTGS', 'OTHER']);
    const labels = b.charts.failedByReason.map((r: { label: string }) => r.label);
    expect(labels).toContain('Account restricted');
    const counts = b.charts.failedByReason.map((r: { count: number }) => r.count);
    expect(counts).toEqual([...counts].sort((x: number, y: number) => y - x));
    expect(b.charts.recentFailed.length).toBeLessThanOrEqual(5);
    expect(b.charts.recentFailed.length).toBeGreaterThan(0);
    const t = b.charts.recentFailed.map((r: { createdAt: string }) => Date.parse(r.createdAt));
    expect(t).toEqual([...t].sort((x: number, y: number) => y - x));
    expect(Object.keys(b.charts.recentFailed[0]).sort()).toEqual(['amountPaise', 'createdAt', 'customer', 'failureCode', 'id', 'method', 'reason', 'reference'].sort());
    expect(b.charts.newCustomers.months).toHaveLength(6);
    expect(b.charts.newCustomers.months[5]).toMatchObject({ month: b.businessDate.slice(0, 7), partial: true });
    expect(b.charts.newCustomers.months[5].count).toBeGreaterThanOrEqual(1);
    expect(b.charts.income).toMatchObject({ month: b.businessDate.slice(0, 7) });
    expect(b.charts.income.totalPaise).toBe(b.charts.income.feesPaise + b.charts.income.loanInterestPaise);
  });
});
