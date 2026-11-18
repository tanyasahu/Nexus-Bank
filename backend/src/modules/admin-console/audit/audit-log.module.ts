import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';

/** Module 06 B11: audit log viewer and export (ADR-0031). */
@Module({
  imports: [BankingModule, AuditModule],
  controllers: [AuditLogController],
  providers: [AuditLogService],
})
export class AuditLogModule {}
