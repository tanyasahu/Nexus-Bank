import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ActivationService } from '../activation/activation.service';
import {
  EmailVerificationRecord,
  EmailVerificationState,
  MobileVerificationRecord,
  MobileVerificationState,
} from './verification.types';

// Sandbox defaults (technical-design.md §1 notes): email link 24h, OTP 10
// min expiry, 30s resend cooldown, max 5 OTP attempts before requiring
// resend.
const EMAIL_LINK_EXPIRY_MS = 24 * 60 * 60 * 1000;
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;

/**
 * Email and mobile verification — two fully independent state machines
 * (business-requirements.md Decision 3, technical-design.md §5.1/§5.2).
 * Neither alone advances KYC or activation; ActivationService.recompute()
 * is called after every successful VERIFIED transition so the denormalized
 * Customer.activated column stays in sync (ADR-0002, §3).
 *
 * Phase 1 note: there is no email/SMS provider wired up, and no extra
 * token/OTP table in the schema (technical-design.md §1 lists none) — this
 * service holds pending tokens/OTPs in an in-memory map keyed by
 * customerId, clearly a sandbox simplification, not a production pattern.
 * A real build would persist these server-side (e.g. Redis, per the SOW's
 * mandated infra) and actually dispatch email/SMS.
 */
@Injectable()
export class VerificationService {
  private readonly emailRecords = new Map<string, EmailVerificationRecord>();
  private readonly mobileRecords = new Map<string, MobileVerificationRecord>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly activation: ActivationService,
  ) {}

  private async getCustomerOrThrow(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException('Customer not found.');
    return customer;
  }

  // --- Email ---------------------------------------------------------

  async sendEmailVerification(customerId: string) {
    await this.getCustomerOrThrow(customerId);

    const token = crypto.randomUUID();
    this.emailRecords.set(customerId, {
      token,
      state: EmailVerificationState.PENDING,
      expiresAt: new Date(Date.now() + EMAIL_LINK_EXPIRY_MS),
    });

    // SIMULATED: no real email provider; token is returned directly for
    // the sandbox demo instead of being emailed.
    return { state: EmailVerificationState.PENDING, devToken: token, expiresInSeconds: EMAIL_LINK_EXPIRY_MS / 1000 };
  }

  async confirmEmail(customerId: string, token: string) {
    const record = this.emailRecords.get(customerId);
    if (!record) {
      throw new BadRequestException('No pending email verification found. Request a new one.');
    }

    if (record.expiresAt.getTime() < Date.now()) {
      record.state = EmailVerificationState.EXPIRED;
      throw new BadRequestException('Verification link expired. Request a new one.');
    }

    if (record.token !== token) {
      throw new BadRequestException('Invalid verification token.');
    }

    record.state = EmailVerificationState.VERIFIED;

    await this.prisma.customer.update({ where: { id: customerId }, data: { emailVerified: true } });

    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'EMAIL_VERIFIED',
    });

    await this.activation.recompute(customerId);

    return { state: EmailVerificationState.VERIFIED };
  }

  // --- Mobile ----------------------------------------------------------

  private generateOtp(): string {
    // SIMULATED OTP — deterministic 6-digit code, never dispatched via a
    // real SMS provider.
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async sendMobileOtp(customerId: string) {
    await this.getCustomerOrThrow(customerId);

    const existing = this.mobileRecords.get(customerId);
    if (existing && Date.now() - existing.lastSentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw new BadRequestException('Please wait before requesting another OTP.');
    }

    const otp = this.generateOtp();
    this.mobileRecords.set(customerId, {
      otp,
      state: MobileVerificationState.PENDING,
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
      attempts: 0,
      lastSentAt: new Date(),
    });

    // SIMULATED: no real SMS provider; OTP is returned directly for the
    // sandbox demo instead of being texted.
    return { state: MobileVerificationState.PENDING, devOtp: otp, expiresInSeconds: OTP_EXPIRY_MS / 1000 };
  }

  async confirmMobileOtp(customerId: string, otp: string) {
    const record = this.mobileRecords.get(customerId);
    if (!record) {
      throw new BadRequestException('No pending OTP found. Request a new one.');
    }

    if (record.state === MobileVerificationState.LOCKED) {
      throw new BadRequestException('Too many incorrect attempts. Request a new OTP after the cooldown.');
    }

    if (record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP expired. Request a new one.');
    }

    if (record.otp !== otp) {
      record.attempts += 1;
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        record.state = MobileVerificationState.LOCKED;
        throw new BadRequestException('Too many incorrect attempts. Request a new OTP after the cooldown.');
      }
      throw new BadRequestException('Incorrect OTP.');
    }

    record.state = MobileVerificationState.VERIFIED;

    await this.prisma.customer.update({ where: { id: customerId }, data: { mobileVerified: true } });

    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'MOBILE_VERIFIED',
    });

    await this.activation.recompute(customerId);

    return { state: MobileVerificationState.VERIFIED };
  }
}
