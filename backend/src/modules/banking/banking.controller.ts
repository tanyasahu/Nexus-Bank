import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentCustomer } from '../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../customer-identity/common/guards/activated.guard';
import { AccountsService, ActivityFilter } from './accounts/accounts.service';
import { OverviewService } from './accounts/overview.service';
import { StatementsService } from './accounts/statements.service';
import {
  AddBeneficiaryDto,
  CreateScheduleDto,
  OpenAccountDto,
  OtpDto,
  PaymentDto,
  PreferencesDto,
  UpdateScheduleDto,
} from './banking.dto';
import { BeneficiariesService } from './beneficiaries/beneficiaries.service';
import { billAmountPaise } from './common/banking-rules';
import { IdempotencyService, requireIdempotencyKey } from './common/idempotency.service';
import { toNum } from './common/money';
import { NotificationsService } from './notifications/notifications.service';
import { CreatePaymentInput, PaymentsService } from './payments/payments.service';
import { SandboxClock } from './sandbox/sandbox-clock.service';
import { SchedulesService } from './schedules/schedules.service';

const parseDate = (s?: string, endOfDay = false) => {
  if (!s) return undefined;
  const d = new Date(`${s.slice(0, 10)}T${endOfDay ? '23:59:59.999' : '00:00:00'}+05:30`);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`Invalid date: ${s}`);
  return d;
};

const ACTIVITY_TYPES: ActivityFilter[] = ['all', 'credit', 'debit', 'reversed'];
const activityType = (t?: string): ActivityFilter => (ACTIVITY_TYPES.includes(t as ActivityFilter) ? (t as ActivityFilter) : 'all');

/** Module 02 customer API — contract in docs/modules/banking/technical-design.md §4. */
@Controller('banking')
@UseGuards(ActivatedGuard)
export class BankingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly overviewService: OverviewService,
    private readonly statements: StatementsService,
    private readonly beneficiaries: BeneficiariesService,
    private readonly payments: PaymentsService,
    private readonly schedules: SchedulesService,
    private readonly notifications: NotificationsService,
    private readonly idempotency: IdempotencyService,
    private readonly clock: SandboxClock,
  ) {}

  // ---------------------------------------------------------------- overview

  @Get('overview')
  overview(@CurrentCustomer() customerId: string) {
    return this.overviewService.overview(customerId);
  }

  @Get('insights')
  insights(@CurrentCustomer() customerId: string, @Query('months') months?: string) {
    return this.overviewService.insights(customerId, Math.min(12, Math.max(1, Number(months) || 6)));
  }

  @Patch('preferences')
  preferences(@CurrentCustomer() customerId: string, @Body() dto: PreferencesDto) {
    return this.overviewService.setPreferences(customerId, dto);
  }

  // ---------------------------------------------------------------- accounts

  @Get('accounts')
  listAccounts(@CurrentCustomer() customerId: string) {
    return this.accounts.list(customerId);
  }

  @Post('accounts')
  openAccount(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: OpenAccountDto) {
    return this.idempotency.run(customerId, requireIdempotencyKey(key), 'POST /banking/accounts', () =>
      this.accounts.openExtra(customerId, dto.type),
    );
  }

  @Get('accounts/:id')
  account(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.details(customerId, id);
  }

  @Get('accounts/:id/activity')
  async activity(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: Record<string, string>,
  ) {
    await this.accounts.owned(customerId, id);
    return this.accounts.activity(customerId, [id], {
      from: parseDate(q.from),
      to: parseDate(q.to, true),
      type: activityType(q.type),
      page: Number(q.page) || 1,
      pageSize: Number(q.pageSize) || 20,
    });
  }

  @Get('accounts/:id/balance-history')
  balanceHistory(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Query('months') months?: string) {
    const m = [3, 6, 12].includes(Number(months)) ? Number(months) : 6;
    return this.accounts.balanceHistory(customerId, id, m);
  }

  @Get('accounts/:id/statement')
  async statement(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: Record<string, string>,
    @Res() res: Response,
  ) {
    const to = parseDate(q.to, true) ?? this.clock.now();
    const from = parseDate(q.from) ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (from > to) throw new BadRequestException('Start date must be before end date.');
    const file = await this.statements.generate(customerId, id, from, to, q.format === 'csv' ? 'csv' : 'pdf');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }

  @Get('transactions')
  async transactions(@CurrentCustomer() customerId: string, @Query() q: Record<string, string>) {
    const ids = q.accountId
      ? [(await this.accounts.owned(customerId, q.accountId)).id]
      : (await this.accounts.list(customerId)).map((a) => a.id);
    return this.accounts.activity(customerId, ids, {
      from: parseDate(q.from),
      to: parseDate(q.to, true),
      type: activityType(q.type),
      q: q.q?.slice(0, 60),
      page: Number(q.page) || 1,
      pageSize: Number(q.pageSize) || 20,
    });
  }

  // ----------------------------------------------------------- beneficiaries

  @Get('beneficiaries')
  listBeneficiaries(@CurrentCustomer() customerId: string) {
    return this.beneficiaries.list(customerId);
  }

  @Get('beneficiaries/lookup')
  lookup(@Query('accountNumber') accountNumber: string) {
    if (!accountNumber) throw new BadRequestException('accountNumber is required.');
    return this.beneficiaries.lookup(accountNumber);
  }

  @Post('beneficiaries')
  addBeneficiary(@CurrentCustomer() customerId: string, @Body() dto: AddBeneficiaryDto) {
    return this.beneficiaries.add(customerId, dto);
  }

  @Delete('beneficiaries/:id')
  @HttpCode(204)
  removeBeneficiary(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.beneficiaries.remove(customerId, id);
  }

  // ---------------------------------------------------------------- payments

  @Get('limits')
  limits(@CurrentCustomer() customerId: string) {
    return this.payments.limits(customerId);
  }

  @Post('payments/quote')
  @HttpCode(200)
  quote(@CurrentCustomer() customerId: string, @Body() dto: PaymentDto) {
    return this.payments.quote(customerId, this.toInput(dto));
  }

  @Post('payments')
  createPayment(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: PaymentDto) {
    return this.payments.create(customerId, requireIdempotencyKey(key), this.toInput(dto));
  }

  @Post('payments/:id/confirm')
  @HttpCode(200)
  confirm(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string,
    @Body() dto: OtpDto,
  ) {
    // Replaying the same key returns the stored receipt. Rule errors (e.g. a
    // wrong OTP) are not stored, so a retry with the same key re-evaluates.
    return this.idempotency.run(customerId, requireIdempotencyKey(key), `POST /banking/payments/${id}/confirm`, () =>
      this.payments.confirm(customerId, id, dto.otp),
    );
  }

  @Post('payments/:id/resend-otp')
  @HttpCode(200)
  resendOtp(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.resendOtp(customerId, id);
  }

  @Get('payments')
  history(@CurrentCustomer() customerId: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.payments.history(customerId, Math.max(1, Number(page) || 1), Math.min(100, Math.max(1, Number(pageSize) || 20)));
  }

  @Get('payments/:id')
  payment(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(customerId, id);
  }

  @Get('payments/:id/receipt.pdf')
  async receiptPdf(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const pdf = await this.payments.receiptPdf(customerId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="NEXUS-receipt-${id.slice(0, 8)}.pdf"`);
    res.send(pdf);
  }

  private toInput(dto: PaymentDto): CreatePaymentInput {
    // cards-loans-deposits TD §9.3 item 1: cardId is required for CARD_BILL and rejected otherwise.
    if (dto.kind === 'CARD_BILL') {
      if (!dto.cardId) throw new BadRequestException('cardId is required.');
      return { kind: 'CARD_BILL', fromAccountId: dto.fromAccountId, cardId: dto.cardId, amountPaise: dto.amountPaise };
    }
    if (dto.cardId) throw new BadRequestException('cardId is only allowed for a card bill payment.');
    if (dto.kind === 'TRANSFER') {
      if (!dto.beneficiaryId && !dto.toOwnAccountId) throw new BadRequestException('beneficiaryId or toOwnAccountId is required.');
      return {
        kind: 'TRANSFER',
        fromAccountId: dto.fromAccountId,
        beneficiaryId: dto.beneficiaryId,
        toOwnAccountId: dto.toOwnAccountId,
        mode: dto.toOwnAccountId ? 'INTERNAL' : (dto.mode ?? 'NEFT'),
        amountPaise: dto.amountPaise,
        remarks: dto.remarks,
      };
    }
    if (dto.kind === 'UPI') {
      if (!dto.upiId) throw new BadRequestException('upiId is required.');
      return { kind: 'UPI', fromAccountId: dto.fromAccountId, upiId: dto.upiId, amountPaise: dto.amountPaise, remarks: dto.remarks };
    }
    if (!dto.billerId || !dto.consumerNumber) throw new BadRequestException('billerId and consumerNumber are required.');
    return { kind: 'BILL', fromAccountId: dto.fromAccountId, billerId: dto.billerId, consumerNumber: dto.consumerNumber, amountPaise: dto.amountPaise };
  }

  // ------------------------------------------------------------ UPI & bills

  @Get('upi/resolve')
  async resolveUpi(@CurrentCustomer() customerId: string, @Query('upiId') upiId: string) {
    const r = await this.payments.resolveUpi(customerId, upiId ?? '');
    return { upiId: r.upiId, payeeName: r.payeeName, internal: r.internal };
  }

  @Get('billers')
  billers() {
    return this.prisma.biller.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }

  @Get('billers/:id/bill')
  async bill(@CurrentCustomer() customerId: string, @Param('id') id: string, @Query('consumerNumber') consumerNumber: string) {
    const biller = await this.prisma.biller.findUnique({ where: { id } });
    if (!biller) throw new BadRequestException('Unknown biller.');
    if (!consumerNumber?.trim()) throw new BadRequestException(`Enter your ${biller.consumerLabel}.`);
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    const due = new Date(this.clock.now().getTime() + 10 * 24 * 60 * 60 * 1000);
    return {
      billerId: biller.id,
      billerName: biller.name,
      consumerNumber: consumerNumber.trim(),
      customerName: `${customer.firstName} ${customer.lastName}`,
      amountPaise: toNum(billAmountPaise(biller.id, consumerNumber.trim())),
      dueDate: due.toISOString().slice(0, 10),
    };
  }

  // -------------------------------------------------------------- schedules

  @Get('schedules')
  listSchedules(@CurrentCustomer() customerId: string) {
    return this.schedules.list(customerId);
  }

  @Post('schedules')
  createSchedule(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: CreateScheduleDto) {
    return this.schedules.create(customerId, requireIdempotencyKey(key), dto);
  }

  @Post('schedules/:id/confirm')
  @HttpCode(200)
  confirmSchedule(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string,
    @Body() dto: OtpDto,
  ) {
    return this.idempotency.run(customerId, requireIdempotencyKey(key), `POST /banking/schedules/${id}/confirm`, () =>
      this.schedules.confirm(customerId, id, dto.otp),
    );
  }

  @Post('schedules/:id/otp/resend')
  @HttpCode(200)
  resendScheduleOtp(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.resendOtp(customerId, id);
  }

  @Patch('schedules/:id')
  updateSchedule(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateScheduleDto) {
    return this.schedules.update(customerId, id, dto);
  }

  // ---------------------------------------------------------- notifications

  @Get('notifications')
  listNotifications(@CurrentCustomer() customerId: string) {
    return this.notifications.list(customerId);
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  readAll(@CurrentCustomer() customerId: string) {
    return this.notifications.markAllRead(customerId);
  }
}
