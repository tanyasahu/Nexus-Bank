import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, Prisma, UpiPin } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../customer-identity/audit/audit.service';
import { AccountsService } from '../banking/accounts/accounts.service';
import { bankAccountTypeFilter } from '../banking/common/account-types';
import { BankingRuleError } from '../banking/common/rule-error';
import { OtpService } from '../banking/payments/otp.service';
import { SandboxClock } from '../banking/sandbox/sandbox-clock.service';
import { accountTypeLabel, applyPinAttempt, coolingUntil, hashPin, isLocked, maskShort, newSalt, pinMatches, pinProblem, pinState } from './upi-rules';

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The challenge id names the account it is for (`<accountId>.<uuid>`), so no
 * extra table is needed. It cannot be redirected: the OTP hash is bound to the
 * whole id, and the challenge row must belong to the caller.
 */
const challengeAccount = (challengeId: string) => {
  const [accountId, nonce, ...rest] = (challengeId ?? '').split('.');
  return rest.length === 0 && UUID.test(accountId ?? '') && UUID.test(nonce ?? '') ? accountId : null;
};

export interface PinVerifyResult {
  outcome: 'OK' | 'INVALID' | 'LOCKED';
  attemptsLeft: number;
  lockedUntil: Date | null;
}

/**
 * UPI PIN per account (ADR-0044 §2, TD §3): set/reset needs an active debit
 * card on the account (last 4 + expiry) then a simulated OTP. Only a salted
 * hash is stored; the PIN is never logged, audited or returned.
 */
@Injectable()
export class UpiPinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
    private readonly accounts: AccountsService,
  ) {}

  async status(customerId: string) {
    const now = this.clock.now();
    const accounts = await this.prisma.account.findMany({
      where: { customerId, status: 'ACTIVE', type: bankAccountTypeFilter() },
      orderBy: [{ isPrimary: 'desc' }, { openedAt: 'asc' }],
    });
    const pins = await this.prisma.upiPin.findMany({ where: { accountId: { in: accounts.map((a) => a.id) } } });
    const byAccount = new Map(pins.map((p) => [p.accountId, p]));
    return accounts.map((a) => {
      const pin = byAccount.get(a.id) ?? null;
      const cooling = pin ? coolingUntil(pin.setAt, now) : null;
      return {
        accountId: a.id,
        accountType: accountTypeLabel(a.type),
        accountNumberMasked: maskShort(a.accountNumber),
        state: pinState(pin, now),
        ...(cooling ? { coolingUntil: cooling } : {}),
        ...(pin && isLocked(pin.lockedUntil, now) ? { lockedUntil: pin.lockedUntil } : {}),
      };
    });
  }

  /** Step 1 of set/reset: simulated debit-card check, then an OTP (purpose UPI_PIN). */
  async start(customerId: string, input: { accountId: string; cardLast4: string; expiryMonth: number; expiryYear: number }) {
    const account = await this.accounts.owned(customerId, input.accountId);
    if (account.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_RESTRICTED', 'This account can’t use UPI.');
    const year = input.expiryYear < 100 ? 2000 + input.expiryYear : input.expiryYear;
    const card = await this.prisma.card.findFirst({ where: { accountId: account.id, customerId, kind: 'DEBIT', status: 'ACTIVE' } });
    // One generic answer whatever is wrong, so card details can't be probed (BR §3.2).
    if (!card || card.panLast4 !== input.cardLast4 || card.expiryMonth !== input.expiryMonth || card.expiryYear !== year) {
      throw new BankingRuleError('UPI_CARD_MISMATCH', 'These details don’t match an active debit card on this account.');
    }
    const challengeId = `${account.id}.${randomUUID()}`;
    const otp = await this.otp.issue(customerId, 'UPI_PIN', challengeId);
    return { challengeId, otpExpiresAt: otp.otpExpiresAt, devOtp: otp.devOtp };
  }

  /** Step 2: OTP + new PIN. Weak PINs are refused before the OTP is checked, so the code isn't used up. */
  async set(customerId: string, input: { challengeId: string; otp: string; pin: string }) {
    const accountId = challengeAccount(input.challengeId);
    const challenge = accountId
      ? await this.prisma.otpChallenge.findFirst({ where: { targetId: input.challengeId, customerId, purpose: 'UPI_PIN' } })
      : null;
    if (!accountId || !challenge) throw new NotFoundException('PIN request not found. Please start again.');

    const problem = pinProblem(input.pin);
    if (problem === 'FORMAT') throw new BadRequestException('Enter a 6-digit UPI PIN.');
    if (problem === 'WEAK') throw new BankingRuleError('UPI_PIN_WEAK', 'Choose a PIN that isn’t all the same digit or a straight sequence.');

    const check = await this.otp.verify(input.challengeId, input.otp);
    if (!check.ok) {
      throw new BankingRuleError(
        'OTP_INVALID',
        check.exhausted ? 'Too many wrong codes. Please start again.' : `That code isn’t right. ${check.attemptsLeft} attempt(s) left.`,
        { attemptsLeft: check.attemptsLeft },
      );
    }
    const account = await this.accounts.owned(customerId, accountId);
    if (account.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_RESTRICTED', 'This account can’t use UPI.');

    const now = this.clock.now();
    const salt = newSalt();
    const pinHash = hashPin(input.pin, salt);
    await this.prisma.$transaction(async (tx: Tx) => {
      const existing = await tx.upiPin.findUnique({ where: { accountId } });
      await tx.upiPin.upsert({
        where: { accountId },
        create: { accountId, customerId, pinHash, salt, failedAttempts: 0, lockedUntil: null, setAt: now },
        update: { pinHash, salt, failedAttempts: 0, lockedUntil: null, setAt: now },
      });
      await this.audit.write(
        {
          customerId,
          actorType: ActorType.CUSTOMER,
          actorId: customerId,
          action: existing ? 'UPI_PIN_RESET' : 'UPI_PIN_SET',
          metadata: { accountId, unlocked: !!existing && isLocked(existing.lockedUntil, now) },
        },
        tx,
      );
    });
    return { accountId, state: 'ACTIVE' as const, coolingUntil: coolingUntil(now, now) };
  }

  /** For payment create: the account's PIN must be set and not locked. */
  async requireUsable(accountId: string): Promise<UpiPin> {
    const pin = await this.prisma.upiPin.findUnique({ where: { accountId } });
    if (!pin) throw new BankingRuleError('UPI_PIN_NOT_SET', 'Set a UPI PIN for this account first.');
    if (isLocked(pin.lockedUntil, this.clock.now())) {
      throw new BankingRuleError('UPI_PIN_LOCKED', 'Your UPI PIN is locked after 3 wrong attempts. Reset it or try after 24 hours.', {
        lockedUntil: pin.lockedUntil,
      });
    }
    return pin;
  }

  /**
   * One attempt, under a row lock so two devices can't both use the last try.
   * The attempt is committed on its own, whatever the caller does next.
   */
  async verify(customerId: string, accountId: string, pin: string): Promise<PinVerifyResult> {
    const now = this.clock.now();
    return this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT "accountId" FROM upi_pins WHERE "accountId" = ${accountId} FOR UPDATE`;
      const row = await tx.upiPin.findUnique({ where: { accountId } });
      if (!row) throw new BankingRuleError('UPI_PIN_NOT_SET', 'Set a UPI PIN for this account first.');
      const r = applyPinAttempt(row, /^\d{6}$/.test(pin) && pinMatches(pin, row.salt, row.pinHash), now);
      const changed = r.failedAttempts !== row.failedAttempts || (r.lockedUntil?.getTime() ?? null) !== (row.lockedUntil?.getTime() ?? null);
      if (changed) await tx.upiPin.update({ where: { accountId }, data: { failedAttempts: r.failedAttempts, lockedUntil: r.lockedUntil } });
      if (r.justLocked) {
        await this.audit.write(
          {
            customerId,
            actorType: ActorType.CUSTOMER,
            actorId: customerId,
            action: 'UPI_PIN_LOCKED',
            reason: 'TOO_MANY_WRONG_PINS',
            metadata: { accountId, lockedUntil: r.lockedUntil!.toISOString() },
          },
          tx,
        );
      }
      return { outcome: r.outcome, attemptsLeft: r.attemptsLeft, lockedUntil: r.lockedUntil };
    });
  }
}
