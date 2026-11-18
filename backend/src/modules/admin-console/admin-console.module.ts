import { Module } from '@nestjs/common';
import { BankingModule } from '../banking/banking.module';
import { CustomerStatusModule } from '../customer-identity/customer-status/customer-status.module';
import { AdminAccountsController } from './accounts/admin-accounts.controller';
import { AdminAccountsService } from './accounts/admin-accounts.service';
import { AdminCardsController } from './cards/admin-cards.controller';
import { AdminCardsService } from './cards/admin-cards.service';
import { AdminCustomersController } from './customers/admin-customers.controller';
import { AdminCustomersService } from './customers/admin-customers.service';
import { AdminDashboardController } from './dashboard/admin-dashboard.controller';
import { AdminDashboardService } from './dashboard/admin-dashboard.service';
import { AdminDepositsController } from './deposits/admin-deposits.controller';
import { AdminDepositsService } from './deposits/admin-deposits.service';
import { AdminLoansController } from './loans/admin-loans.controller';
import { AdminLoansService } from './loans/admin-loans.service';
import { AdminLedgerService } from './payments/admin-ledger.service';
import { AdminLedgerController, AdminPaymentsController } from './payments/admin-payments.controller';
import { AdminPaymentsService } from './payments/admin-payments.service';

/** Module 06 read-only console APIs (TD §5.1-5.7). No admin route here writes anything. */
@Module({
  imports: [BankingModule, CustomerStatusModule],
  controllers: [
    AdminDashboardController,
    AdminCustomersController,
    AdminAccountsController,
    AdminPaymentsController,
    AdminLedgerController,
    AdminCardsController,
    AdminLoansController,
    AdminDepositsController,
  ],
  providers: [
    AdminDashboardService,
    AdminCustomersService,
    AdminAccountsService,
    AdminPaymentsService,
    AdminLedgerService,
    AdminCardsService,
    AdminLoansService,
    AdminDepositsService,
  ],
})
export class AdminConsoleModule {}
