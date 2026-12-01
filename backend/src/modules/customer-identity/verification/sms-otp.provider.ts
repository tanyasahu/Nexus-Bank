import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { coded } from '../auth/identity-errors';
import { MobileVerificationRecord, MobileVerificationState } from './verification.types';

// Sandbox defaults (customer-identity TD §1): OTP 10 min expiry, 30 s resend
// cooldown, max 5 attempts before a resend is required.
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;

export interface SmsOtpSendResult {
  state: MobileVerificationState.PENDING;
  expiresInSeconds: number;
  /** Sandbox only. Never present in twilio mode (ADR-0041 §6). */
  devOtp?: string;
}

export type SmsOtpCheckResult = 'approved' | 'wrong' | 'expired';

/**
 * Onboarding mobile OTP delivery (ADR-0041 §1). `customerId` is passed to
 * both calls because the sandbox keys its in-memory state by customer.
 */
export interface SmsOtpProvider {
  send(customerId: string, e164: string): Promise<SmsOtpSendResult>;
  check(customerId: string, e164: string, code: string): Promise<SmsOtpCheckResult>;
}

const cooldownError = () => new BadRequestException('Please wait before requesting another OTP.');

/**
 * Today's simulated OTP, unchanged: generated here, held in memory, returned
 * as `devOtp`, never texted. Its own failures throw today's messages, so
 * `check` only ever resolves to 'approved'.
 */
@Injectable()
export class SandboxSmsOtpProvider implements SmsOtpProvider {
  private readonly records = new Map<string, MobileVerificationRecord>();

  private generateOtp(): string {
    // SIMULATED OTP — 6-digit code, never dispatched via a real SMS provider.
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async send(customerId: string, _e164: string): Promise<SmsOtpSendResult> {
    const existing = this.records.get(customerId);
    if (existing && Date.now() - existing.lastSentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw cooldownError();
    }

    const otp = this.generateOtp();
    this.records.set(customerId, {
      otp,
      state: MobileVerificationState.PENDING,
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
      attempts: 0,
      lastSentAt: new Date(),
    });

    // SIMULATED: the OTP is returned for the sandbox demo instead of texted.
    return { state: MobileVerificationState.PENDING, devOtp: otp, expiresInSeconds: OTP_EXPIRY_MS / 1000 };
  }

  async check(customerId: string, _e164: string, code: string): Promise<SmsOtpCheckResult> {
    const record = this.records.get(customerId);
    if (!record) {
      throw new BadRequestException('No pending OTP found. Request a new one.');
    }

    if (record.state === MobileVerificationState.LOCKED) {
      throw new BadRequestException('Too many incorrect attempts. Request a new OTP after the cooldown.');
    }

    if (record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP expired. Request a new one.');
    }

    if (record.otp !== code) {
      record.attempts += 1;
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        record.state = MobileVerificationState.LOCKED;
        throw new BadRequestException('Too many incorrect attempts. Request a new OTP after the cooldown.');
      }
      throw new BadRequestException('Incorrect OTP.');
    }

    record.state = MobileVerificationState.VERIFIED;
    return 'approved';
  }
}

const smsUnavailable = () => coded(503, 'SMS_PROVIDER_UNAVAILABLE', 'We couldn’t send a text right now. Please try again in a few minutes.');
const rateLimited = () => coded(429, 'OTP_RATE_LIMITED', 'Too many codes sent to this number. Wait a few minutes.');

/**
 * Twilio Verify over plain fetch (ADR-0041 §2): Twilio owns the code, its
 * expiry and attempts. We keep the 30 s per-customer cooldown and an
 * in-memory daily send cap that resets at local midnight (§4).
 *
 * Never log the auth token or the code: logs carry only HTTP status and
 * Twilio's numeric error code.
 */
@Injectable()
export class TwilioVerifyProvider implements SmsOtpProvider {
  private readonly logger = new Logger('TwilioVerify');
  private readonly lastSentAt = new Map<string, number>();
  private sends = { day: '', count: 0 };

  private settings() {
    return {
      base: (process.env.TWILIO_VERIFY_BASE_URL || 'https://verify.twilio.com').replace(/\/+$/, ''),
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      serviceSid: process.env.TWILIO_VERIFY_SERVICE_SID || '',
      cap: Number(process.env.TWILIO_DAILY_SEND_CAP) > 0 ? Math.floor(Number(process.env.TWILIO_DAILY_SEND_CAP)) : 10,
    };
  }

  /** Local calendar day, so the cap resets at local midnight. */
  private today() {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  private sentToday() {
    if (this.sends.day !== this.today()) this.sends = { day: this.today(), count: 0 };
    return this.sends.count;
  }

  private async post(path: string, fields: Record<string, string>): Promise<{ status: number; body: { status?: string; code?: number } }> {
    const s = this.settings();
    if (!s.accountSid || !s.authToken || !s.serviceSid) {
      this.logger.error('Twilio Verify is not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_VERIFY_SERVICE_SID).');
      throw smsUnavailable();
    }
    let res: Response;
    try {
      res = await fetch(`${s.base}/v2/Services/${encodeURIComponent(s.serviceSid)}/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${s.accountSid}:${s.authToken}`).toString('base64')}`,
        },
        body: new URLSearchParams(fields).toString(),
      });
    } catch {
      this.logger.warn(`Twilio ${path}: network error`);
      throw smsUnavailable();
    }
    let body: { status?: string; code?: number } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body };
  }

  async send(customerId: string, e164: string): Promise<SmsOtpSendResult> {
    const last = this.lastSentAt.get(customerId);
    if (last !== undefined && Date.now() - last < OTP_RESEND_COOLDOWN_MS) throw cooldownError();
    if (this.sentToday() >= this.settings().cap) {
      throw coded(429, 'OTP_DAILY_CAP_REACHED', "Today's SMS allowance for this demo is used up. Try again tomorrow.");
    }

    const { status, body } = await this.post('Verifications', { To: e164, Channel: 'sms' });
    if (status < 200 || status >= 300) {
      this.logger.warn(`Twilio Verifications failed: HTTP ${status}${body.code ? `, code ${body.code}` : ''}`);
      if (body.code === 21608) {
        throw coded(400, 'MOBILE_NOT_ALLOWED_ON_TRIAL', 'This demo can only text phone numbers verified in the Twilio trial account.');
      }
      if (body.code === 60203 || status === 429) throw rateLimited();
      throw smsUnavailable();
    }

    this.sentToday();
    this.sends.count += 1;
    this.lastSentAt.set(customerId, Date.now());
    return { state: MobileVerificationState.PENDING, expiresInSeconds: OTP_EXPIRY_MS / 1000 };
  }

  async check(_customerId: string, e164: string, code: string): Promise<SmsOtpCheckResult> {
    const { status, body } = await this.post('VerificationCheck', { To: e164, Code: code });
    if (status === 404) return 'expired';
    if (status >= 200 && status < 300) {
      if (body.status === 'approved') return 'approved';
      if (body.status === 'pending') return 'wrong';
    }
    this.logger.warn(`Twilio VerificationCheck failed: HTTP ${status}${body.code ? `, code ${body.code}` : ''}`);
    throw smsUnavailable();
  }
}

/** E.164 for a stored 10-digit mobile (ADR-0041 §3). */
export const toE164 = (mobile: string) => {
  const digits = mobile.replace(/\D/g, '');
  const cc = (process.env.MOBILE_COUNTRY_CODE || '+91').trim();
  return `${cc.startsWith('+') ? cc : `+${cc}`}${digits}`;
};
