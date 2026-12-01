import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SESSION_COOKIE_NAME } from '../common/middleware/session.middleware';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';
import { isKeycloakMode } from './identity-config';
import { clearCustomerSession, REFRESH_COOKIE, setCustomerSession, setSandboxCustomerSession } from './session-cookies';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { session, ...body } = await this.authService.login(dto.customerIdOrMobile, dto.password);
    // Keycloak mode: tokens go only into httpOnly cookies (ADR-0040). Sandbox: cookie = customer id.
    if (session) setCustomerSession(res, session);
    else setSandboxCustomerSession(res, body.customerId);
    return body;
  }

  @Post('logout')
  async logout(@CurrentCustomer() customerId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!isKeycloakMode()) {
      res.clearCookie(SESSION_COOKIE_NAME);
      return this.authService.logout(customerId);
    }
    const refresh: string | undefined = req.cookies?.[REFRESH_COOKIE];
    clearCustomerSession(res);
    return this.authService.logout(customerId, refresh);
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
