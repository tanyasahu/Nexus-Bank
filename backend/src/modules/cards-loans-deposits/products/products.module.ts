import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { CardsModule } from '../cards/cards.module';
import { DepositsModule } from '../deposits/deposits.module';
import { LoansModule } from '../loans/loans.module';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

/** Module 03 dashboard aggregation (TD §5.1). Imports the product modules; nothing imports it. */
@Module({
  imports: [BankingModule, CardsModule, LoansModule, DepositsModule],
  controllers: [ProductsController],
  providers: [ProductsService],
})
export class ProductsModule {}
