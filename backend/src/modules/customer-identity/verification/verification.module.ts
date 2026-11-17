import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ActivationModule } from '../activation/activation.module';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';

@Module({
  imports: [AuditModule, ActivationModule],
  controllers: [VerificationController],
  providers: [VerificationService],
})
export class VerificationModule {}
