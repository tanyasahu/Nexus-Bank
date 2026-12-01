import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ActivationModule } from '../activation/activation.module';
import { AuthModule } from '../auth/auth.module';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';
import { SandboxSmsOtpProvider, TwilioVerifyProvider } from './sms-otp.provider';

@Module({
  imports: [AuditModule, ActivationModule, AuthModule],
  controllers: [VerificationController],
  providers: [VerificationService, SandboxSmsOtpProvider, TwilioVerifyProvider],
})
export class VerificationModule {}
