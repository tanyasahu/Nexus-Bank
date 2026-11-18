import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, PaymentMode, Prisma, ScheduledTransfer, ScheduleFrequency } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { AccountsService } from '../accounts/accounts.service';
import { BeneficiariesService } from '../beneficiaries/beneficiaries.service';
import { nextRunDate } from '../common/banking-rules';
import { maskAccount, toNum } from '../common/money';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { ACCOUNT_RESTRICTED, BankingRuleError, FREEZE_CODES } from '../common/rule-error';
import { NotificationsService } from '../notifications/notifications.service';
import { MAX_ATTEMPTS, OtpService } from '../payments/otp.service';
import { PaymentsService } from '../payments/payments.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

export interface CreateScheduleInput {
  fromAccountId: string;
  beneficiaryId: string;
  mode: PaymentMode;
  amountPaise: number;
  frequency: ScheduleFrequency;
  startDate: string; // ISO date; runs at 09:00 IST
  runsTotal?: number;
  remarks?: string;
}

/** Scheduled / recurring transfers (ADR-0015 §4): same payment path, limits and idempotency. */
@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly beneficiaries: BeneficiariesService,
    private readonly payments: PaymentsService,
    private readonly otp: OtpService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly customerStatus: CustomerStatusService,
  ) {}

  private async view(s: ScheduledTransfer) {
    const [b, a] = await Promise.all([
      this.prisma.beneficiary.findUnique({ where: { id: s.beneficiaryId } }),
      this.prisma.account.findUnique({ where: { id: s.fromAccountId } }),
    ]);
    return {
      id: s.id,
      beneficiaryName: b ? b.nickname || b.name : 'Removed payee',
      fromAccountMasked: a ? maskAccount(a.accountNumber) : '',
      amountPaise: toNum(s.amountPaise),
      mode: s.mode,
      frequency: s.frequency,
      dayOfMonth: s.dayOfMonth,
      nextRunAt: s.nextRunAt,
      runsTotal: s.runsTotal,
      runsDone: s.runsDone,
      status: s.status,
      // Only an AWAITING_OTP → CANCELLED transition can carry wrong OTPs: once
      // confirmed, no further codes are verified for the schedule.
      failureReason:
        s.status === 'CANCELLED' && (await this.otp.wrongAttempts(s.id)) >= MAX_ATTEMPTS ? ('AUTHENTICATION_FAILED' as const) : null,
      remarks: s.remarks,
    };
  }

  async list(customerId: string) {
    const items = await this.prisma.scheduledTransfer.findMany({
      where: { customerId, status: { in: ['ACTIVE', 'PAUSED', 'COMPLETED'] } },
      orderBy: { nextRunAt: 'asc' },
    });
    return Promise.all(items.map((s) => this.view(s)));
  }

  private async ownedSchedule(customerId: string, id: string) {
    const s = await this.prisma.scheduledTransfer.findFirst({ where: { id, customerId } });
    if (!s) throw new NotFoundException('Scheduled transfer not found.');
    return s;
  }

  async create(customerId: string, idempotencyKey: string, input: CreateScheduleInput) {
    await this.customerStatus.assertCanDebit(customerId);
    const existing = await this.prisma.scheduledTransfer.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
    });
    if (existing) {
      if (existing.status !== 'AWAITING_OTP') return { scheduleId: existing.id, status: existing.status, otpExpiresAt: null, devOtp: null };
      return { scheduleId: existing.id, status: existing.status, ...(await this.otp.issue(customerId, 'SCHEDULE', existing.id)) };
    }
    await this.accounts.owned(customerId, input.fromAccountId);
    const b = await this.beneficiaries.owned(customerId, input.beneficiaryId);
    const amount = BigInt(input.amountPaise);
    if (amount <= 0n) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');
    if ((b.kind === 'INTERNAL') !== (input.mode === 'INTERNAL')) {
      throw new BankingRuleError('MODE_NOT_ALLOWED', 'This transfer mode is not available for this person.');
    }
    if (input.runsTotal !== undefined && (input.runsTotal < 1 || input.runsTotal > 120)) {
      throw new BankingRuleError('INVALID_RUNS', 'Number of transfers must be between 1 and 120.');
    }
    const firstRun = new Date(`${input.startDate.slice(0, 10)}T09:00:00+05:30`);
    if (Number.isNaN(firstRun.getTime()) || firstRun.getTime() < this.clock.now().getTime() - 60_000) {
      throw new BankingRuleError('INVALID_START_DATE', 'Choose a start date from today onwards.');
    }
    const s = await this.prisma.scheduledTransfer.create({
      data: {
        customerId,
        fromAccountId: input.fromAccountId,
        beneficiaryId: b.id,
        amountPaise: amount,
        mode: input.mode,
        remarks: input.remarks?.trim() || null,
        frequency: input.frequency,
        dayOfMonth: Number(input.startDate.slice(8, 10)),
        nextRunAt: firstRun,
        runsTotal: input.frequency === 'ONCE' ? 1 : (input.runsTotal ?? null),
        status: 'AWAITING_OTP',
        idempotencyKey,
      },
    });
    return { scheduleId: s.id, status: s.status, ...(await this.otp.issue(customerId, 'SCHEDULE', s.id)) };
  }

  async confirm(customerId: string, id: string, otp: string) {
    await this.customerStatus.assertCanDebit(customerId);
    const s = await this.ownedSchedule(customerId, id);
    if (s.status !== 'AWAITING_OTP') return this.view(s);
    const check = await this.otp.verify(s.id, otp);
    if (!check.ok) {
      if (check.exhausted) {
        const cancelled = await this.prisma.scheduledTransfer.update({ where: { id }, data: { status: 'CANCELLED' } });
        await this.audit.write({
          customerId,
          actorType: ActorType.CUSTOMER,
          actorId: customerId,
          action: 'SCHEDULE_AUTH_FAILED',
          reason: 'AUTHENTICATION_FAILED',
          metadata: { scheduleId: id, from: 'AWAITING_OTP', to: 'CANCELLED' },
        });
        return this.view(cancelled);
      }
      throw new BankingRuleError('OTP_INVALID', `That code isn’t right. ${check.attemptsLeft} attempt(s) left.`, {
        attemptsLeft: check.attemptsLeft,
      });
    }
    const active = await this.prisma.scheduledTransfer.update({ where: { id }, data: { status: 'ACTIVE' } });
    await this.audit.write({ customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'SCHEDULE_CREATED', metadata: { scheduleId: id } });
    return this.view(active);
  }

  /** New code for a schedule awaiting OTP; same 3-resend cap as payments. */
  async resendOtp(customerId: string, id: string) {
    const s = await this.ownedSchedule(customerId, id);
    if (s.status !== 'AWAITING_OTP') throw new BankingRuleError('NOT_AWAITING_OTP', 'This scheduled transfer is already set up or cancelled.');
    return this.otp.issue(customerId, 'SCHEDULE', s.id);
  }

  async update(customerId: string, id: string, patch: { amountPaise?: number; status?: 'PAUSED' | 'ACTIVE' | 'CANCELLED' }) {
    const s = await this.ownedSchedule(customerId, id);
    if (['CANCELLED', 'COMPLETED', 'AWAITING_OTP'].includes(s.status)) {
      throw new BankingRuleError('SCHEDULE_NOT_EDITABLE', 'This scheduled transfer can’t be changed.');
    }
    const data: Prisma.ScheduledTransferUpdateInput = {};
    if (patch.amountPaise !== undefined) {
      if (patch.amountPaise <= 0) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');
      data.amountPaise = BigInt(patch.amountPaise);
    }
    if (patch.status) data.status = patch.status;
    const updated = await this.prisma.scheduledTransfer.update({ where: { id }, data });
    await this.audit.write({ customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'SCHEDULE_UPDATED', metadata: { scheduleId: id, ...patch } });
    return this.view(updated);
  }

  /**
   * Runs every due schedule once. Each run is its own payment with an
   * idempotency key of schedule id + run number, so a crash mid-run can never
   * pay twice. A failed run (limit/balance) is recorded, the customer is
   * notified, and the schedule continues (ADR-0015 §4).
   */
  async runDue() {
    const due = await this.prisma.scheduledTransfer.findMany({
      where: { status: 'ACTIVE', nextRunAt: { lte: this.clock.now() } },
    });
    for (const s of due) {
      const runNumber = s.runsDone + 1;
      const runKey = `schedule:${s.id}:${runNumber}`;
      try {
        const created = await this.payments.create(s.customerId, runKey, {
          kind: 'TRANSFER',
          fromAccountId: s.fromAccountId,
          beneficiaryId: s.beneficiaryId,
          mode: s.mode,
          amountPaise: Number(s.amountPaise),
          remarks: s.remarks ?? undefined,
        });
        await this.prisma.payment.update({ where: { id: created.paymentId }, data: { scheduledTransferId: s.id } });
        // Authorized once at setup with OTP — runs execute without a new code.
        await this.payments.execute(created.paymentId);
      } catch (e) {
        if (!(e instanceof BankingRuleError) && !(e instanceof NotFoundException)) throw e;
        const message = (e.getResponse() as { message: string }).message;
        const rawCode = e instanceof BankingRuleError ? e.code : 'PAYEE_NOT_FOUND';
        const code = (FREEZE_CODES as readonly string[]).includes(rawCode) ? ACCOUNT_RESTRICTED : rawCode;
        // Recorded in history as "didn't go — not taken" (business-requirements §2.3, §2.8).
        await this.payments.recordFailedRun(s, runKey, code, message);
        await this.notifications.notify(
          s.customerId,
          'PAYMENT_FAILED',
          'Scheduled transfer didn’t go',
          `${message} No money was taken. The schedule continues.`,
        );
      }
      const finished = s.runsTotal !== null && runNumber >= s.runsTotal;
      await this.prisma.scheduledTransfer.update({
        where: { id: s.id },
        data: {
          runsDone: runNumber,
          status: finished ? 'COMPLETED' : 'ACTIVE',
          nextRunAt: finished || s.frequency === 'ONCE' ? s.nextRunAt : nextRunDate(s.nextRunAt, s.frequency, s.dayOfMonth),
        },
      });
    }
    return due.length;
  }
}
