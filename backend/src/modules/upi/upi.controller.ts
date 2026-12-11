import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseFilters, UseGuards } from '@nestjs/common';
import { CurrentCustomer } from '../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../customer-identity/common/guards/activated.guard';
import { IdempotencyService, requireIdempotencyKey } from '../banking/common/idempotency.service';
import { CollectService } from './collect.service';
import { HandlesService } from './handles.service';
import { UpiPaymentsService } from './upi-payments.service';
import { UpiPinService } from './upi-pin.service';
import { UpiErrorFilter } from './upi-error.filter';
import { ApproveCollectDto, AuthorizeUpiDto, CreateCollectDto, CreateUpiPaymentDto, PinSetDto, PinStartDto, SetHandleAccountDto } from './upi.dto';

/** Module 08 UPI API — contract in docs/modules/upi/technical-design.md §5. Activated customers only (ADR-0003). */
@Controller('upi')
@UseGuards(ActivatedGuard)
@UseFilters(UpiErrorFilter)
export class UpiController {
  constructor(
    private readonly handles: HandlesService,
    private readonly pins: UpiPinService,
    private readonly payments: UpiPaymentsService,
    private readonly collect: CollectService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // -------------------------------------------------------------- handles

  @Get('handles')
  listHandles(@CurrentCustomer() customerId: string) {
    return this.handles.list(customerId);
  }

  @Patch('handles/:handle')
  setHandleAccount(@CurrentCustomer() customerId: string, @Param('handle') handle: string, @Body() dto: SetHandleAccountDto) {
    return this.handles.setAccount(customerId, handle, dto.accountId);
  }

  @Get('resolve')
  resolve(@CurrentCustomer() customerId: string, @Query('q') q?: string) {
    return this.handles.resolveView(customerId, q ?? '');
  }

  // ------------------------------------------------------------------ PIN

  @Get('pin/status')
  pinStatus(@CurrentCustomer() customerId: string) {
    return this.pins.status(customerId);
  }

  @Post('pin/start')
  @HttpCode(200)
  pinStart(@CurrentCustomer() customerId: string, @Body() dto: PinStartDto) {
    return this.pins.start(customerId, dto);
  }

  @Post('pin')
  @HttpCode(200)
  pinSet(@CurrentCustomer() customerId: string, @Body() dto: PinSetDto) {
    return this.pins.set(customerId, dto);
  }

  // ------------------------------------------------------------- payments

  @Get('limits')
  limits(@CurrentCustomer() customerId: string, @Query('accountId') accountId?: string) {
    return this.payments.limits(customerId, accountId || undefined);
  }

  @Post('payments')
  createPayment(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: CreateUpiPaymentDto) {
    return this.payments.create(customerId, requireIdempotencyKey(key), dto);
  }

  @Post('payments/:id/authorize')
  @HttpCode(200)
  authorize(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string,
    @Body() dto: AuthorizeUpiDto,
  ) {
    // Same key → the stored receipt. Rule errors (wrong PIN) are not stored, so a retry re-evaluates.
    return this.idempotency.run(customerId, requireIdempotencyKey(key), `POST /upi/payments/${id}/authorize`, () =>
      this.payments.authorize(customerId, id, dto.pin),
    );
  }

  @Post('payments/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.cancel(customerId, id);
  }

  @Get('payments')
  history(
    @CurrentCustomer() customerId: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('direction') direction?: string,
  ) {
    const d = direction ? direction.toUpperCase() : 'ALL';
    if (d !== 'ALL' && d !== 'SENT' && d !== 'RECEIVED') throw new BadRequestException('direction must be ALL, SENT or RECEIVED.');
    return this.payments.history(
      customerId,
      Math.max(1, Number(page) || 1),
      Math.min(100, Math.max(1, Number(pageSize) || 20)),
      d === 'ALL' ? undefined : d,
    );
  }

  @Get('payments/:id')
  payment(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(customerId, id);
  }

  // -------------------------------------------------------------- collect

  @Post('collect')
  createCollect(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: CreateCollectDto) {
    return this.collect.create(customerId, requireIdempotencyKey(key), dto);
  }

  @Get('collect')
  listCollect(@CurrentCustomer() customerId: string, @Query('role') role?: string) {
    if (role !== 'incoming' && role !== 'outgoing') throw new BadRequestException('role must be incoming or outgoing.');
    return this.collect.list(customerId, role);
  }

  @Post('collect/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string,
    @Body() dto: ApproveCollectDto,
  ) {
    return this.collect.approve(customerId, id, requireIdempotencyKey(key), dto);
  }

  @Post('collect/:id/decline')
  @HttpCode(200)
  decline(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.collect.decline(customerId, id);
  }

  @Post('collect/:id/cancel')
  @HttpCode(200)
  cancelCollect(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.collect.cancel(customerId, id);
  }
}
