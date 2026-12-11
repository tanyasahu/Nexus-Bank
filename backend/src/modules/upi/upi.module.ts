import { Module } from '@nestjs/common';
import { BankingModule } from '../banking/banking.module';
import { AuditModule } from '../customer-identity/audit/audit.module';
import { CollectService } from './collect.service';
import { HandlesService } from './handles.service';
import { UpiPaymentsService } from './upi-payments.service';
import { UpiPinService } from './upi-pin.service';
import { UpiSettlementService } from './upi-settlement.service';
import { UpiController } from './upi.controller';

/**
 * Module 08 — UPI on a simulated rail (ADR-0043, ADR-0044; technical-design
 * §3). Imports Banking (Payments' shared executor, Ledger, Otp, Accounts,
 * Notifications, scheduler registry) and Audit. Nothing here calls NPCI, a PSP
 * or any real payment API (SOW §7).
 */
@Module({
  imports: [BankingModule, AuditModule],
  controllers: [UpiController],
  providers: [HandlesService, UpiPinService, UpiPaymentsService, CollectService, UpiSettlementService],
})
export class UpiModule {}
