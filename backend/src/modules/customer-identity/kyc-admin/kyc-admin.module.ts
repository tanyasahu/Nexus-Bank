import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ActivationModule } from '../activation/activation.module';
import { KycAdminController } from './kyc-admin.controller';
import { KycAdminService } from './kyc-admin.service';

@Module({
  imports: [AuditModule, ActivationModule],
  controllers: [KycAdminController],
  providers: [KycAdminService],
})
export class KycAdminModule {}
