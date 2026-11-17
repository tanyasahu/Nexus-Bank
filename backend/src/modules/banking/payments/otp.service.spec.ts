import { OtpService } from './otp.service';

/**
 * Regression (QA, Module 02): resending a code used to reset the wrong-attempt
 * counter, so "3 attempts" could be bypassed indefinitely. Rules
 * (business-requirements §3): 3 wrong codes in total per payment/schedule,
 * across resends; at most 3 resends.
 */
type Row = { id: string; customerId: string; purpose: string; targetId: string; otpHash: string; expiresAt: Date; attempts: number; consumedAt: Date | null; createdAt: Date };

function fakePrisma() {
  const rows: Row[] = [];
  let seq = 0;
  const match = (r: Row, where: Partial<Row>) =>
    Object.entries(where).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v);
  return {
    rows,
    customer: { findUniqueOrThrow: async () => ({ id: 'c1', comfortMode: false }) },
    otpChallenge: {
      count: async ({ where }: { where: Partial<Row> }) => rows.filter((r) => match(r, where)).length,
      findMany: async ({ where }: { where: Partial<Row> }) => rows.filter((r) => match(r, where)),
      findFirst: async ({ where }: { where: Partial<Row> }) =>
        rows.filter((r) => match(r, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
      aggregate: async ({ where }: { where: Partial<Row> }) => ({
        _sum: { attempts: rows.filter((r) => match(r, where)).reduce((s, r) => s + r.attempts, 0) },
      }),
      create: async ({ data }: { data: Omit<Row, 'id' | 'attempts' | 'consumedAt' | 'createdAt'> }) => {
        const row: Row = { ...data, id: `otp${++seq}`, attempts: 0, consumedAt: null, createdAt: new Date(Date.now() + seq) };
        rows.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const r = rows.find((x) => x.id === where.id)!;
        Object.assign(r, data);
        return r;
      },
      updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
        const hit = rows.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
  };
}

const clock = { now: () => new Date() };
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

describe('OtpService attempt and resend limits', () => {
  it('counts wrong attempts across resends: 3 wrong in total exhausts the target', async () => {
    const svc = new OtpService(fakePrisma() as never, clock as never);
    let { devOtp } = await svc.issue('c1', 'PAYMENT', 'pay-1');
    expect(await svc.verify('pay-1', wrong(devOtp))).toEqual({ ok: false, exhausted: false, attemptsLeft: 2 });
    expect(await svc.verify('pay-1', wrong(devOtp))).toEqual({ ok: false, exhausted: false, attemptsLeft: 1 });

    ({ devOtp } = await svc.issue('c1', 'PAYMENT', 'pay-1')); // resend must NOT reset the counter
    expect(await svc.verify('pay-1', wrong(devOtp))).toEqual({ ok: false, exhausted: true, attemptsLeft: 0 });
  });

  it('a correct code after a resend still works if fewer than 3 wrong attempts were made', async () => {
    const svc = new OtpService(fakePrisma() as never, clock as never);
    const first = await svc.issue('c1', 'PAYMENT', 'pay-2');
    await svc.verify('pay-2', wrong(first.devOtp));
    const second = await svc.issue('c1', 'PAYMENT', 'pay-2');
    expect(await svc.verify('pay-2', second.devOtp)).toEqual({ ok: true });
  });

  it('allows 3 resends and refuses the 4th with 422 OTP_RESEND_LIMIT', async () => {
    const svc = new OtpService(fakePrisma() as never, clock as never);
    await svc.issue('c1', 'SCHEDULE', 'sch-1'); // initial code
    await svc.issue('c1', 'SCHEDULE', 'sch-1'); // resend 1
    await svc.issue('c1', 'SCHEDULE', 'sch-1'); // resend 2
    await svc.issue('c1', 'SCHEDULE', 'sch-1'); // resend 3
    await expect(svc.issue('c1', 'SCHEDULE', 'sch-1')).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({ code: 'OTP_RESEND_LIMIT' }),
    });
  });

  it('wrongAttempts reports the total across all codes for a target', async () => {
    const svc = new OtpService(fakePrisma() as never, clock as never);
    const a = await svc.issue('c1', 'SCHEDULE', 'sch-2');
    await svc.verify('sch-2', wrong(a.devOtp));
    const b = await svc.issue('c1', 'SCHEDULE', 'sch-2');
    await svc.verify('sch-2', wrong(b.devOtp));
    expect(await svc.wrongAttempts('sch-2')).toBe(2);
  });
});
