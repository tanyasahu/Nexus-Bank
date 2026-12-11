import { randomUUID } from 'crypto';
import { BankingRuleError } from '../banking/common/rule-error';
import { UpiPinService } from './upi-pin.service';
import { hashPin } from './upi-rules';
import { UPI } from './upi.config';

/**
 * Unit spec for the PIN service (TD §7 "attempt counting and 24 h lock").
 * Prisma is an in-memory fake; $transaction runs the callback on the same fake.
 */
const NOW = new Date('2026-12-02T10:00:00Z');
const CUSTOMER = 'cust-1';
const ACCOUNT = randomUUID();

type PinRow = { accountId: string; customerId: string; pinHash: string; salt: string; failedAttempts: number; lockedUntil: Date | null; setAt: Date };

function setup() {
  const pins = new Map<string, PinRow>();
  const audits: Array<Record<string, unknown>> = [];
  const challenges: Array<{ targetId: string; customerId: string; purpose: string }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    $queryRaw: jest.fn(async () => []),
    upiPin: {
      findUnique: jest.fn(async ({ where }: { where: { accountId: string } }) => pins.get(where.accountId) ?? null),
      update: jest.fn(async ({ where, data }: { where: { accountId: string }; data: Partial<PinRow> }) => {
        const row = { ...pins.get(where.accountId)!, ...data };
        pins.set(where.accountId, row);
        return row;
      }),
      upsert: jest.fn(async ({ where, create, update }: { where: { accountId: string }; create: PinRow; update: Partial<PinRow> }) => {
        const prev = pins.get(where.accountId);
        const row = prev ? { ...prev, ...update } : create;
        pins.set(where.accountId, row as PinRow);
        return row;
      }),
    },
    otpChallenge: {
      findFirst: jest.fn(async ({ where }: { where: { targetId: string; customerId: string } }) =>
        challenges.find((c) => c.targetId === where.targetId && c.customerId === where.customerId) ?? null,
      ),
    },
  };
  const otp = { issue: jest.fn(), verify: jest.fn(async () => ({ ok: true })) };
  const audit = { write: jest.fn(async (i: Record<string, unknown>) => audits.push(i)) };
  const clock = { now: () => NOW };
  const accounts = { owned: jest.fn(async (_c: string, id: string) => ({ id, status: 'ACTIVE', customerId: CUSTOMER })) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svc = new UpiPinService(prisma as any, otp as any, audit as any, clock as any, accounts as any);
  const seedPin = (pin = '482915', extra: Partial<PinRow> = {}) =>
    pins.set(ACCOUNT, { accountId: ACCOUNT, customerId: CUSTOMER, salt: 'salt', pinHash: hashPin(pin, 'salt'), failedAttempts: 0, lockedUntil: null, setAt: NOW, ...extra });
  return { svc, pins, audits, challenges, otp, seedPin };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof BankingRuleError) return e.code;
    throw e;
  }
  return null;
};

describe('UpiPinService.verify', () => {
  it('no PIN → UPI_PIN_NOT_SET', async () => {
    const { svc } = setup();
    expect(await codeOf(svc.verify(CUSTOMER, ACCOUNT, '482915'))).toBe('UPI_PIN_NOT_SET');
  });

  it('wrong, wrong, wrong → 2 left, 1 left, then locked 24 h with one UPI_PIN_LOCKED audit', async () => {
    const { svc, pins, audits, seedPin } = setup();
    seedPin();
    expect(await svc.verify(CUSTOMER, ACCOUNT, '111222')).toMatchObject({ outcome: 'INVALID', attemptsLeft: 2 });
    expect(await svc.verify(CUSTOMER, ACCOUNT, '111222')).toMatchObject({ outcome: 'INVALID', attemptsLeft: 1 });
    expect(pins.get(ACCOUNT)!.failedAttempts).toBe(2);
    const third = await svc.verify(CUSTOMER, ACCOUNT, '111222');
    expect(third).toMatchObject({ outcome: 'LOCKED', attemptsLeft: 0 });
    expect(pins.get(ACCOUNT)).toMatchObject({ failedAttempts: 0, lockedUntil: new Date(NOW.getTime() + UPI.pinLockMs) });
    expect(audits.filter((a) => a.action === 'UPI_PIN_LOCKED')).toHaveLength(1);
    // locked: even the right PIN is refused, no second lock audit
    expect(await svc.verify(CUSTOMER, ACCOUNT, '482915')).toMatchObject({ outcome: 'LOCKED' });
    expect(audits.filter((a) => a.action === 'UPI_PIN_LOCKED')).toHaveLength(1);
  });

  it('a correct PIN resets the attempt counter', async () => {
    const { svc, pins, seedPin } = setup();
    seedPin('482915', { failedAttempts: 2 });
    expect(await svc.verify(CUSTOMER, ACCOUNT, '482915')).toMatchObject({ outcome: 'OK' });
    expect(pins.get(ACCOUNT)!.failedAttempts).toBe(0);
  });
});

describe('UpiPinService.set', () => {
  const challengeId = `${ACCOUNT}.${randomUUID()}`;

  it('weak PIN → UPI_PIN_WEAK before the OTP is checked (so the code is not used up)', async () => {
    const { svc, otp, challenges } = setup();
    challenges.push({ targetId: challengeId, customerId: CUSTOMER, purpose: 'UPI_PIN' });
    expect(await codeOf(svc.set(CUSTOMER, { challengeId, otp: '123123', pin: '123456' }))).toBe('UPI_PIN_WEAK');
    expect(otp.verify).not.toHaveBeenCalled();
  });

  it('someone else’s challenge → 404 (no OTP check)', async () => {
    const { svc, otp, challenges } = setup();
    challenges.push({ targetId: challengeId, customerId: 'someone-else', purpose: 'UPI_PIN' });
    await expect(svc.set(CUSTOMER, { challengeId, otp: '123123', pin: '482915' })).rejects.toMatchObject({ status: 404 });
    expect(otp.verify).not.toHaveBeenCalled();
  });

  it('first set: stores only a salted hash, starts cooling, audits UPI_PIN_SET without the PIN', async () => {
    const { svc, pins, audits, challenges } = setup();
    challenges.push({ targetId: challengeId, customerId: CUSTOMER, purpose: 'UPI_PIN' });
    const r = await svc.set(CUSTOMER, { challengeId, otp: '123123', pin: '482915' });
    expect(r).toEqual({ accountId: ACCOUNT, state: 'ACTIVE', coolingUntil: new Date(NOW.getTime() + UPI.coolingWindowMs) });
    const row = pins.get(ACCOUNT)!;
    expect(row.pinHash).toBe(hashPin('482915', row.salt));
    expect(JSON.stringify(row)).not.toContain('482915');
    expect(audits.map((a) => a.action)).toEqual(['UPI_PIN_SET']);
    expect(JSON.stringify(audits)).not.toContain('482915');
  });

  it('reset of a locked PIN unlocks it and audits UPI_PIN_RESET', async () => {
    const { svc, pins, audits, challenges, seedPin } = setup();
    seedPin('482915', { lockedUntil: new Date(NOW.getTime() + 3_600_000), setAt: new Date(NOW.getTime() - 86_400_000 * 3) });
    challenges.push({ targetId: challengeId, customerId: CUSTOMER, purpose: 'UPI_PIN' });
    await svc.set(CUSTOMER, { challengeId, otp: '123123', pin: '730194' });
    expect(pins.get(ACCOUNT)).toMatchObject({ lockedUntil: null, failedAttempts: 0, setAt: NOW });
    expect(audits.map((a) => a.action)).toEqual(['UPI_PIN_RESET']);
  });

  it('wrong OTP → OTP_INVALID with attempts left; nothing stored', async () => {
    const { svc, pins, otp, challenges } = setup();
    challenges.push({ targetId: challengeId, customerId: CUSTOMER, purpose: 'UPI_PIN' });
    otp.verify.mockResolvedValueOnce({ ok: false, exhausted: false, attemptsLeft: 2 } as never);
    expect(await codeOf(svc.set(CUSTOMER, { challengeId, otp: '000000', pin: '482915' }))).toBe('OTP_INVALID');
    expect(pins.size).toBe(0);
  });
});
