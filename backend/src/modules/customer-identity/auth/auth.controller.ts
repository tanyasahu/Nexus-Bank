import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SESSION_COOKIE_NAME } from '../common/middleware/session.middleware';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  // Phase 1 sandbox runs over plain HTTP locally — secure cookies would
  // silently never be sent. Flip this on once served over HTTPS.
  secure: false,
};

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto.customerIdOrMobile, dto.password);
    res.cookie(SESSION_COOKIE_NAME, result.customerId, SESSION_COOKIE_OPTIONS);
    return result;
  }

  @Post('logout')
  async logout(@CurrentCustomer() customerId: string, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE_NAME);
    return this.authService.logout(customerId);
  }

  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    const identifier = dto.email ?? dto.mobile;
    return this.authService.forgotPassword(identifier!);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }
}
