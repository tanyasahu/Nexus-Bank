import { Body, Controller, Post } from '@nestjs/common';
import { VerificationService } from './verification.service';
import { ConfirmEmailDto, SendEmailDto } from './dto/confirm-email.dto';
import { ConfirmOtpDto, SendOtpDto } from './dto/confirm-otp.dto';

@Controller('verification')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Post('email/send')
  sendEmail(@Body() dto: SendEmailDto) {
    return this.verificationService.sendEmailVerification(dto.customerId);
  }

  @Post('email/confirm')
  confirmEmail(@Body() dto: ConfirmEmailDto) {
    return this.verificationService.confirmEmail(dto.customerId, dto.token);
  }

  @Post('mobile/send-otp')
  sendOtp(@Body() dto: SendOtpDto) {
    return this.verificationService.sendMobileOtp(dto.customerId);
  }

  @Post('mobile/confirm-otp')
  confirmOtp(@Body() dto: ConfirmOtpDto) {
    return this.verificationService.confirmMobileOtp(dto.customerId, dto.otp);
  }
}
