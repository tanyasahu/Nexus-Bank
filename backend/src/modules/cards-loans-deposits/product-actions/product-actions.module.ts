import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { Registry } from '../../banking/common/registries';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { PRODUCT_ACTION_HANDLERS } from './product-action-handlers';
import { ProductActionsController } from './product-actions.controller';
import { ProductActionsService } from './product-actions.service';

/**
 * Shared OTP-gated actions (TD §4.3). Cards / loans / deposits modules import
 * this and register a ProductActionHandler per kind in onModuleInit.
 */
@Module({
  imports: [BankingModule, AuditModule],
  controllers: [ProductActionsController],
  providers: [ProductActionsService, { provide: PRODUCT_ACTION_HANDLERS, useFactory: () => new Registry() }],
  exports: [ProductActionsService, PRODUCT_ACTION_HANDLERS],
})
export class ProductActionsModule {}
