import { Module } from '@nestjs/common';
import { AuditModule } from '../customer-identity/audit/audit.module';
import { AccountsService } from './accounts/accounts.service';
import { ActivationListener } from './accounts/activation.listener';
import { OverviewService } from './accounts/overview.service';
import { StatementsService } from './accounts/statements.service';
import { BankingController } from './banking.controller';
import { BeneficiariesService } from './beneficiaries/beneficiaries.service';
import { BankingBootstrapService } from './bootstrap/banking-bootstrap.service';
import { IdempotencyService } from './common/idempotency.service';
import { InterestService } from './interest/interest.service';
import { LedgerService } from './ledger/ledger.service';
import { NotificationsService } from './notifications/notifications.service';
import { OtpService } from './payments/otp.service';
import { PaymentsService } from './payments/payments.service';
import { SandboxClock } from './sandbox/sandbox-clock.service';
import { SandboxController } from './sandbox/sandbox.controller';
import { SchedulerService } from './sandbox/scheduler.service';
import { SchedulesService } from './schedules/schedules.service';

@Module({
  imports: [AuditModule],
  controllers: [BankingController, SandboxController],
  providers: [
    SandboxClock,
    BankingBootstrapService,
    LedgerService,
    NotificationsService,
    AccountsService,
    OverviewService,
    StatementsService,
    ActivationListener,
    BeneficiariesService,
    OtpService,
    PaymentsService,
    SchedulesService,
    InterestService,
    SchedulerService,
    IdempotencyService,
  ],
  exports: [AccountsService, LedgerService],
})
export class BankingModule {}
