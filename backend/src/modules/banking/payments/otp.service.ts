import { Injectable } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { BankingRuleError } from '../common/rule-error';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

/** Wrong codes allowed per payment/schedule, counted across resends (business-requirements §3). */
export const MAX_ATTEMPTS = 3;
/** Resends allowed per payment/schedule after the first code. */
export const MAX_RESENDS = 3;
const STANDARD_TTL_MS = 5 * 60 * 1000;
const COMFORT_TTL_MS = 10 * 60 * 1000; // comfort mode: "OTP valid 10 min" (ADR-0013)

const hash = (targetId: string, otp: string) => crypto.createHash('sha256').update(`${targetId}:${otp}`).digest('hex');

export type OtpCheck = { ok: true } | { ok: false; exhausted: boolean; attemptsLeft: number };

/**
 * Transaction OTPs (ADR-0015 §3). Sandbox returns the code to the caller
 * (`devOtp`) because there is no SMS provider (SOW §7); only a hash is stored.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
  ) {}

  async issue(customerId: string, purpose: OtpPurpose, targetId: string) {
    // Every code after the first is a resend; cap them so a target can't be
    // re-issued codes indefinitely.
    const issued = await this.prisma.otpChallenge.count({ where: { targetId } });
    if (issued > MAX_RESENDS) {
      throw new BankingRuleError(
        'OTP_RESEND_LIMIT',
        `You’ve already asked for a new code ${MAX_RESENDS} times. Please start again.`,
      );
    }
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(this.clock.now().getTime() + (customer.comfortMode ? COMFORT_TTL_MS : STANDARD_TTL_MS));
    // A new code replaces any earlier one for the same target.
    await this.prisma.otpChallenge.updateMany({
      where: { targetId, consumedAt: null },
      data: { consumedAt: this.clock.now() },
    });
    await this.prisma.otpChallenge.create({
      data: { customerId, purpose, targetId, otpHash: hash(targetId, otp), expiresAt },
    });
    return { otpExpiresAt: expiresAt, devOtp: otp };
  }

  /** Total wrong codes entered for a target, across every code issued for it. */
  async wrongAttempts(targetId: string): Promise<number> {
    const r = await this.prisma.otpChallenge.aggregate({ where: { targetId }, _sum: { attempts: true } });
    return r._sum.attempts ?? 0;
  }

  /**
   * Records the attempt in its own write, so a wrong code is counted even if
   * the caller then throws. Wrong attempts are counted per target across
   * resends — a new code does not reset the count.
   */
  async verify(targetId: string, otp: string): Promise<OtpCheck> {
    const wrongSoFar = await this.wrongAttempts(targetId);
    if (wrongSoFar >= MAX_ATTEMPTS) return { ok: false, exhausted: true, attemptsLeft: 0 };
    const c = await this.prisma.otpChallenge.findFirst({
      where: { targetId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!c) throw new BankingRuleError('OTP_EXPIRED', 'This code has expired. Ask for a new one.');
    if (c.expiresAt < this.clock.now()) {
      throw new BankingRuleError('OTP_EXPIRED', 'This code has expired. Ask for a new one.');
    }
    if (c.otpHash === hash(targetId, otp.trim())) {
      await this.prisma.otpChallenge.update({ where: { id: c.id }, data: { consumedAt: this.clock.now() } });
      return { ok: true };
    }
    const total = wrongSoFar + 1;
    const exhausted = total >= MAX_ATTEMPTS;
    await this.prisma.otpChallenge.update({
      where: { id: c.id },
      data: { attempts: c.attempts + 1, consumedAt: exhausted ? this.clock.now() : null },
    });
    return { ok: false, exhausted, attemptsLeft: MAX_ATTEMPTS - total };
  }
}
