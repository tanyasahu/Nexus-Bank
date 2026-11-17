import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AutoChecksService } from './auto-checks.service';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [AuditModule],
  controllers: [KycController],
  providers: [KycService, AutoChecksService],
  exports: [AutoChecksService],
})
export class KycModule {}
