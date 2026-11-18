import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { Registry } from '../../banking/common/registries';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { APPLICATION_APPROVERS } from './application-approvers';
import { ApplicationAdminService } from './application-admin.service';
import { AdminApplicationsController, ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';

/**
 * Shared loan + credit-card applications (ADR-0021, TD §5.3, §5.6). Product
 * modules import it and register an ApplicationApprover per type.
 */
@Module({
  imports: [BankingModule, AuditModule],
  controllers: [ApplicationsController, AdminApplicationsController],
  providers: [ApplicationsService, ApplicationAdminService, { provide: APPLICATION_APPROVERS, useFactory: () => new Registry() }],
  exports: [ApplicationsService, ApplicationAdminService, APPLICATION_APPROVERS],
})
export class ApplicationsModule {}
