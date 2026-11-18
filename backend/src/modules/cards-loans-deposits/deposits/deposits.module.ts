import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { ProductActionsModule } from '../product-actions/product-actions.module';
import { DepositsController } from './deposits.controller';
import { DepositsJobs } from './deposits.jobs';
import { DepositsService } from './deposits.service';

/**
 * Module 03 deposits (TD §5.5, §6). Registers DEPOSIT_OPEN / DEPOSIT_PREMATURE
 * handlers, three SCHEDULED_JOBS and the RD coming-up provider.
 * Job order within a slot is registration order: import this module AFTER
 * the loans module (BEFORE_TRANSFERS: EMI then RD) and the cards module
 * (AFTER_INTEREST: statements, overdue, then accrual, maturity) — TD §6.
 */
@Module({
  imports: [BankingModule, AuditModule, ProductActionsModule],
  controllers: [DepositsController],
  providers: [DepositsService, DepositsJobs],
  exports: [DepositsService, DepositsJobs],
})
export class DepositsModule {}
