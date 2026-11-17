import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { RegistrationService } from './registration.service';
import { SaveDraftDto } from './dto/save-draft.dto';
import { SubmitRegistrationDto } from './dto/submit-registration.dto';
import { SESSION_COOKIE_NAME } from '../common/middleware/session.middleware';

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: false,
};

@Controller('registration')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  @Post()
  saveDraft(@Body() dto: SaveDraftDto) {
    return this.registrationService.saveDraft(dto);
  }

  @Post('submit')
  async submit(@Body() dto: SubmitRegistrationDto, @Res({ passthrough: true }) res: Response) {
    const customer = await this.registrationService.submit(dto);
    // Registration immediately establishes a session (ADR-0003: login
    // works before activation) — the customer lands on /onboarding/status
    // right after, which needs an authenticated session to call
    // GET /kyc/status.
    res.cookie(SESSION_COOKIE_NAME, customer.id, SESSION_COOKIE_OPTIONS);
    return { customerId: customer.id };
  }
}
