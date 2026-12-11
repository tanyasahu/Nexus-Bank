import { Module } from '@nestjs/common';
import { AuditModule } from '../customer-identity/audit/audit.module';
import { CustomerStatusService } from '../customer-identity/customer-status/customer-status.service';
import { AccountsService } from './accounts/accounts.service';
import { ActivationListener } from './accounts/activation.listener';
import { OverviewService } from './accounts/overview.service';
import { StatementsService } from './accounts/statements.service';
import { BankingController } from './banking.controller';
import { BeneficiariesService } from './beneficiaries/beneficiaries.service';
import { BankingBootstrapService } from './bootstrap/banking-bootstrap.service';
import { IdempotencyService } from './common/idempotency.service';
import { COMING_UP_PROVIDERS, Registry, SCHEDULED_JOBS } from './common/registries';
import { InterestService } from './interest/interest.service';
import { LedgerService } from './ledger/ledger.service';
import { NotificationsService } from './notifications/notifications.service';
import { OtpService } from './payments/otp.service';
import { PaymentsService } from './payments/payments.service';
import { SandboxClock } from './sandbox/sandbox-clock.service';
import { SandboxController } from './sandbox/sandbox.controller';
import { SchedulerService } from './sandbox/scheduler.service';
import { SchedulesService } from './schedules/schedules.service';

/**
 * Module 02 — Banking. Module 03 (cards-loans-deposits) imports this module and
 * plugs into the two registries; this module never imports Module 03 and uses
 * no forwardRef (cards-loans-deposits technical-design §9.2 items 9, 10, 12).
 * PaymentsService is exported for Module 08 (upi) only, which reuses its
 * shared executor (upi technical-design §3); Module 03 does not use it.
 */
@Module({
  imports: [AuditModule],
  controllers: [BankingController, SandboxController],
  providers: [
    SandboxClock,
    BankingBootstrapService,
    LedgerService,
    NotificationsService,
    CustomerStatusService,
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
    // Fresh per application instance (useFactory, not a shared useValue).
    { provide: SCHEDULED_JOBS, useFactory: () => new Registry() },
    { provide: COMING_UP_PROVIDERS, useFactory: () => new Registry() },
  ],
  exports: [
    AccountsService,
    PaymentsService,
    LedgerService,
    OtpService,
    NotificationsService,
    CustomerStatusService,
    IdempotencyService,
    SandboxClock,
    BankingBootstrapService,
    SCHEDULED_JOBS,
    COMING_UP_PROVIDERS,
  ],
})
export class BankingModule {}
