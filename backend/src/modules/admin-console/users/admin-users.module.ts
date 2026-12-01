import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/** Module 06 B10: roles matrix and admin users (ADR-0030). */
@Module({
  imports: [BankingModule, AuditModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService],
})
export class AdminUsersModule {}
