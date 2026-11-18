import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, Matches } from 'class-validator';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { ProductActionsService } from './product-actions.service';

export class ConfirmProductActionDto {
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) otp!: string;
  /** CARD_PIN_CHANGE only; validated by the handler before the OTP (TD §4.3 step 3). */
  @IsOptional() @IsString() newPin?: string;
  @IsOptional() @IsString() confirmPin?: string;
}

/** TD §5.1 shared OTP step for every Module 03 product action. */
@Controller('product-actions')
@UseGuards(ActivatedGuard)
export class ProductActionsController {
  constructor(private readonly actions: ProductActionsService) {}

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmProductActionDto,
  ) {
    // The action row itself is the idempotency record (TD §4.3): DONE/FAILED return the stored
    // response. No Idempotency-Key is required; a client that still sends one is ignored.
    return this.actions.confirm(customerId, id, dto);
  }

  @Post(':id/resend-otp')
  @HttpCode(200)
  resend(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.resend(customerId, id);
  }
}
