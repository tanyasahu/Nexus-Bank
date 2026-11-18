import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { IdempotencyService, requireIdempotencyKey } from '../../banking/common/idempotency.service';
import { DepositQuoteDto, EmptyDto, OpenDepositDto } from './deposits.dto';
import { DepositsService } from './deposits.service';

/** TD §5.5. Static routes are declared before `:id` (TD §1 "Routing"). */
@Controller('deposits')
@UseGuards(ActivatedGuard)
export class DepositsController {
  constructor(
    private readonly deposits: DepositsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('products')
  products() {
    return this.deposits.products();
  }

  @Get('rates')
  rates() {
    return this.deposits.rates();
  }

  @Get('quote')
  quote(@CurrentCustomer() customerId: string, @Query() q: DepositQuoteDto) {
    return this.deposits.quote(customerId, q);
  }

  @Get()
  list(@CurrentCustomer() customerId: string) {
    return this.deposits.list(customerId);
  }

  @Post()
  open(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: OpenDepositDto) {
    const k = requireIdempotencyKey(key);
    return this.idempotency.run(customerId, k, 'POST /deposits', () => this.deposits.createOpen(customerId, k, dto));
  }

  @Get(':id')
  detail(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.deposits.detail(customerId, id);
  }

  @Get(':id/premature-quote')
  prematureQuote(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.deposits.prematureQuote(customerId, id);
  }

  @Post(':id/premature-withdrawal')
  premature(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string,
    @Body() _dto: EmptyDto,
  ) {
    const k = requireIdempotencyKey(key);
    return this.idempotency.run(customerId, k, `POST /deposits/${id}/premature-withdrawal`, () => this.deposits.createPremature(customerId, id, k));
  }
}
