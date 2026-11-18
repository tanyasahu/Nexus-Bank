import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { IdempotencyService, requireIdempotencyKey } from '../../banking/common/idempotency.service';
import { CardApplicationsService } from './card-applications.service';
import { CardPinHandler } from './card-pin.handler';
import { CardPurchaseService } from './card-purchase.service';
import { CardStatementsService } from './card-statements.service';
import { CARD_PRODUCTS, DEMO_MERCHANTS } from './cards.constants';
import { BlockCardDto, CardApplicationDto, ControlsPatchDto, SimulatePurchaseDto } from './cards.dto';
import { CardsService } from './cards.service';

const paging = (page?: string, pageSize?: string) => {
  const p = Math.max(1, parseInt(page ?? '1', 10) || 1);
  const s = Math.min(100, Math.max(1, parseInt(pageSize ?? '20', 10) || 20));
  return [p, s] as const;
};

/** Cards customer API — cards-loans-deposits TD §5.2. Static routes are declared before `:id`. */
@Controller('cards')
@UseGuards(ActivatedGuard)
export class CardsController {
  constructor(
    private readonly cards: CardsService,
    private readonly purchases: CardPurchaseService,
    private readonly statements: CardStatementsService,
    private readonly pin: CardPinHandler,
    private readonly applications: CardApplicationsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // ---------------------------------------------------------------- static
  @Get('products')
  products() {
    return CARD_PRODUCTS;
  }

  @Get('demo-merchants')
  demoMerchants() {
    return DEMO_MERCHANTS;
  }

  @Post('applications')
  apply(@CurrentCustomer() customerId: string, @Headers('idempotency-key') key: string, @Body() dto: CardApplicationDto) {
    const k = requireIdempotencyKey(key);
    return this.idempotency.run(customerId, k, 'POST /cards/applications', () => this.applications.apply(customerId, dto, k));
  }

  @Get()
  list(@CurrentCustomer() customerId: string, @Query('includeBlocked') includeBlocked?: string) {
    return this.cards.list(customerId, includeBlocked === 'true');
  }

  // ---------------------------------------------------------------- :id
  @Get(':id')
  detail(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.detail(customerId, id);
  }

  @Get(':id/transactions')
  transactions(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.cards.transactions(customerId, id, ...paging(page, pageSize));
  }

  @Get(':id/activity')
  activity(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.cards.activity(customerId, id, ...paging(page, pageSize));
  }

  @Post(':id/lock')
  @HttpCode(200)
  lock(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.setLocked(customerId, id, true);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.setLocked(customerId, id, false);
  }

  @Patch(':id/controls')
  controls(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ControlsPatchDto) {
    return this.cards.updateControls(customerId, id, dto);
  }

  @Post(':id/block')
  @HttpCode(200)
  block(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string, @Body() dto: BlockCardDto) {
    return this.idempotency.run(customerId, requireIdempotencyKey(key), `POST /cards/${id}/block`, () => this.cards.block(customerId, id, dto.reason));
  }

  @Post(':id/pin/request')
  pinRequest(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string) {
    const k = requireIdempotencyKey(key);
    return this.idempotency.run(customerId, k, `POST /cards/${id}/pin/request`, () => this.pin.request(customerId, id, k));
  }

  @Post(':id/simulate-purchase')
  @HttpCode(200)
  simulate(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string, @Body() dto: SimulatePurchaseDto) {
    const k = requireIdempotencyKey(key);
    return this.idempotency.run(customerId, k, `POST /cards/${id}/simulate-purchase`, () => this.purchases.simulate(customerId, id, dto, k));
  }

  @Get(':id/statements')
  statementsList(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.statements.list(customerId, id);
  }

  @Get(':id/statements/:statementId.pdf')
  async statementPdf(
    @CurrentCustomer() customerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('statementId', ParseUUIDPipe) statementId: string,
    @Res() res: Response,
  ) {
    const f = await this.statements.pdf(customerId, id, statementId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.send(f.body);
  }
}
