import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ActivationService } from '../activation/activation.service';
import { coded } from '../auth/identity-errors';
import { isKeycloakMode, smsOtpMode } from '../auth/identity-config';
import { KeycloakIdentityProvider } from '../auth/keycloak.service';
import { SandboxSmsOtpProvider, SmsOtpProvider, toE164, TwilioVerifyProvider } from './sms-otp.provider';
import { EmailVerificationRecord, EmailVerificationState, MobileVerificationState } from './verification.types';

// Sandbox defaults (technical-design.md §1 notes): email link 24h. The OTP
// expiry, cooldown and attempt limit live in sms-otp.provider.ts.
const EMAIL_LINK_EXPIRY_MS = 24 * 60 * 60 * 1000;
const EMAIL_RESEND_COOLDOWN_MS = 30 * 1000;

/**
 * Email and mobile verification — two fully independent state machines
 * (business-requirements.md Decision 3, technical-design.md §5.1/§5.2).
 * Neither alone advances KYC or activation; ActivationService.recompute()
 * is called after every successful VERIFIED transition so the denormalized
 * Customer.activated column stays in sync (ADR-0002, §3).
 *
 * Sandbox mode (default): pending email tokens are held in memory and
 * returned as `devToken`; the mobile OTP comes from SandboxSmsOtpProvider
 * (`devOtp`). Keycloak mode emails a real VERIFY_EMAIL link (Module 07 TD
 * §4.4); twilio mode texts a real OTP through Twilio Verify (TD §5).
 */
@Injectable()
export class VerificationService {
  private readonly emailRecords = new Map<string, EmailVerificationRecord>();
  private readonly emailSentAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly activation: ActivationService,
    @Optional() private readonly sandboxSms: SandboxSmsOtpProvider = new SandboxSmsOtpProvider(),
    @Optional() private readonly twilioSms: TwilioVerifyProvider = new TwilioVerifyProvider(),
    @Optional() private readonly keycloak?: KeycloakIdentityProvider,
  ) {}

  private sms(): SmsOtpProvider {
    return smsOtpMode() === 'twilio' ? this.twilioSms : this.sandboxSms;
  }

  private kc(): KeycloakIdentityProvider {
    if (!this.keycloak) throw new Error('KeycloakIdentityProvider is not wired into VerificationService.');
    return this.keycloak;
  }

  private async getCustomerOrThrow(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException('Customer not found.');
    return customer;
  }

  // --- Email ---------------------------------------------------------

  async sendEmailVerification(customerId: string) {
    const customer = await this.getCustomerOrThrow(customerId);

    if (isKeycloakMode()) {
      const last = this.emailSentAt.get(customerId);
      if (last !== undefined && Date.now() - last < EMAIL_RESEND_COOLDOWN_MS) {
        throw new BadRequestException('Please wait before requesting another email.');
      }
      await this.kc().sendVerifyEmail(customer.authIdentityId);
      this.emailSentAt.set(customerId, Date.now());
      return { state: EmailVerificationState.PENDING, delivery: 'EMAIL' as const, expiresInSeconds: EMAIL_LINK_EXPIRY_MS / 1000, devToken: undefined };
    }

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

  async confirmEmail(customerId: string, token?: string) {
    if (isKeycloakMode()) {
      // The link is clicked in Keycloak; we read the outcome (TD §4.4). `token` is ignored.
      const customer = await this.getCustomerOrThrow(customerId);
      if (!(await this.kc().isEmailVerified(customer.authIdentityId))) {
        throw coded(400, 'EMAIL_NOT_YET_VERIFIED', "We haven't seen the link clicked yet. Open the email we sent, then try again.");
      }
      return this.markEmailVerified(customerId);
    }

    if (!token) {
      throw new BadRequestException('Invalid verification token.');
    }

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
    return this.markEmailVerified(customerId);
  }

  private async markEmailVerified(customerId: string) {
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

  async sendMobileOtp(customerId: string) {
    const customer = await this.getCustomerOrThrow(customerId);
    return this.sms().send(customerId, toE164(customer.mobile));
  }

  async confirmMobileOtp(customerId: string, otp: string) {
    const provider = this.sms();
    // The sandbox keys its OTPs by customer and doesn't need the number, so it
    // skips the lookup (unchanged behaviour); Twilio checks by phone number.
    const e164 = provider === this.twilioSms ? toE164((await this.getCustomerOrThrow(customerId)).mobile) : '';
    const result = await provider.check(customerId, e164, otp);
    if (result === 'wrong') throw new BadRequestException('Incorrect OTP.');
    if (result === 'expired') throw new BadRequestException('OTP expired. Request a new one.');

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
