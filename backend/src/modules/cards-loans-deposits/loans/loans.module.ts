import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { ApplicationsModule } from '../applications/applications.module';
import { ProductActionsModule } from '../product-actions/product-actions.module';
import { LoanLedgerService } from './loan-ledger.service';
import { LoansController } from './loans.controller';
import { LoanApprover, LoanForecloseHandler, LoanPreApprovedHandler } from './loans.handlers';
import { LoansJobs } from './loans.jobs';
import { LoansService } from './loans.service';

/** Module 03 Loans (ADR-0023; TD §5.4, §6 job 2, §7). */
@Module({
  imports: [BankingModule, AuditModule, ApplicationsModule, ProductActionsModule],
  controllers: [LoansController],
  providers: [LoansService, LoanLedgerService, LoansJobs, LoanApprover, LoanPreApprovedHandler, LoanForecloseHandler],
  exports: [LoansService, LoansJobs],
})
export class LoansModule {}
