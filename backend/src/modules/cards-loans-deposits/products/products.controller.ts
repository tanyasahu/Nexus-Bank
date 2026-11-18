import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { ProductsService } from './products.service';

/** cards-loans-deposits TD §5.1 — dashboard summary and sandbox score. */
@Controller('products')
@UseGuards(ActivatedGuard)
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get('summary')
  summary(@CurrentCustomer() customerId: string) {
    return this.products.summary(customerId);
  }

  @Get('sandbox-score')
  sandboxScore(@CurrentCustomer() customerId: string) {
    return this.products.sandboxScore(customerId);
  }
}
