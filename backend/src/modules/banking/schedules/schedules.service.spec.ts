import { BankingRuleError } from '../common/rule-error';
import { SchedulesService } from './schedules.service';

const schedule = (over: Record<string, unknown> = {}) => ({
  id: 'sch-1',
  customerId: 'c1',
  fromAccountId: 'acc-1',
  beneficiaryId: 'ben-1',
  amountPaise: 500_000n,
  mode: 'NEFT',
  remarks: null,
  frequency: 'MONTHLY',
  dayOfMonth: 5,
  nextRunAt: new Date('2026-11-05T03:30:00Z'),
  runsTotal: null,
  runsDone: 0,
  status: 'AWAITING_OTP',
  idempotencyKey: 'k',
  createdAt: new Date(),
  ...over,
});

function build() {
  let current = schedule();
  const prisma = {
    scheduledTransfer: {
      findFirst: jest.fn(async () => current),
      findMany: jest.fn(async () => [current]),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => (current = { ...current, ...data })),
    },
    beneficiary: { findUnique: jest.fn(async () => ({ name: 'Asha', nickname: null })) },
    account: { findUnique: jest.fn(async () => ({ accountNumber: '123456789012' })) },
    payment: { update: jest.fn() },
  };
  const otp = { verify: jest.fn(), issue: jest.fn(), wrongAttempts: jest.fn(async () => 0) };
  const payments = { create: jest.fn(), execute: jest.fn(), recordFailedRun: jest.fn() };
  const notifications = { notify: jest.fn() };
  const audit = { write: jest.fn() };
  const clock = { now: () => new Date('2026-11-05T04:00:00Z') };
  const svc = new SchedulesService(
    prisma as never, {} as never, {} as never, payments as never, otp as never, notifications as never, clock as never, audit as never, { assertCanDebit: jest.fn(async () => undefined) } as never,
  );
  return { svc, prisma, otp, payments, notifications, audit, get current() { return current; }, set(s: ReturnType<typeof schedule>) { current = s; } };
}

describe('SchedulesService.confirm — 3rd wrong OTP', () => {
  it('cancels with failureReason AUTHENTICATION_FAILED and audit-logs it', async () => {
    const t = build();
    t.otp.verify.mockResolvedValue({ ok: false, exhausted: true, attemptsLeft: 0 });
    t.otp.wrongAttempts.mockResolvedValue(3);
    const view = await t.svc.confirm('c1', 'sch-1', '000000');
    expect(view).toMatchObject({ id: 'sch-1', status: 'CANCELLED', failureReason: 'AUTHENTICATION_FAILED' });
    expect(t.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SCHEDULE_AUTH_FAILED', reason: 'AUTHENTICATION_FAILED', customerId: 'c1' }),
    );
  });

  it('an active schedule has failureReason null', async () => {
    const t = build();
    t.otp.verify.mockResolvedValue({ ok: true });
    const view = await t.svc.confirm('c1', 'sch-1', '123456');
    expect(view).toMatchObject({ status: 'ACTIVE', failureReason: null });
  });
});

describe('SchedulesService.runDue — failed run is recorded', () => {
  it('persists a FAILED payment for the run when create throws a rule error, and still notifies', async () => {
    const t = build();
    t.set(schedule({ status: 'ACTIVE' }));
    const err = new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.');
    t.payments.create.mockRejectedValue(err);
    await t.svc.runDue();
    expect(t.payments.recordFailedRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sch-1' }),
      'schedule:sch-1:1',
      'INSUFFICIENT_FUNDS',
      'Not enough money in this account for this payment.',
    );
    expect(t.notifications.notify).toHaveBeenCalledWith('c1', 'PAYMENT_FAILED', expect.any(String), expect.any(String));
    expect(t.current).toMatchObject({ runsDone: 1, status: 'ACTIVE' }); // the schedule continues
  });
});
