import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { AuthModule } from '../../customer-identity/auth/auth.module';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/** Module 06 B10: roles matrix and admin users (ADR-0030). Module 07: Keycloak users in keycloak mode. */
@Module({
  imports: [BankingModule, AuditModule, AuthModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService],
})
export class AdminUsersModule {}
