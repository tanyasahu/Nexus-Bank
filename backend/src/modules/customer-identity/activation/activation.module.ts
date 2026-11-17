import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ActivationService } from './activation.service';

@Module({
  imports: [AuditModule],
  providers: [ActivationService],
  exports: [ActivationService],
})
export class ActivationModule {}
