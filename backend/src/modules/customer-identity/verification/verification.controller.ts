import { Body, Controller, Post } from '@nestjs/common';
import { VerificationService } from './verification.service';
import { ConfirmEmailDto } from './dto/confirm-email.dto';
import { ConfirmOtpDto } from './dto/confirm-otp.dto';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';

@Controller('verification')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Post('email/send')
  sendEmail(@CurrentCustomer() customerId: string) {
    return this.verificationService.sendEmailVerification(customerId);
  }

  @Post('email/confirm')
  confirmEmail(@CurrentCustomer() customerId: string, @Body() dto: ConfirmEmailDto) {
    return this.verificationService.confirmEmail(customerId, dto.token);
  }

  @Post('mobile/send-otp')
  sendOtp(@CurrentCustomer() customerId: string) {
    return this.verificationService.sendMobileOtp(customerId);
  }

  @Post('mobile/confirm-otp')
  confirmOtp(@CurrentCustomer() customerId: string, @Body() dto: ConfirmOtpDto) {
    return this.verificationService.confirmMobileOtp(customerId, dto.otp);
  }
}
