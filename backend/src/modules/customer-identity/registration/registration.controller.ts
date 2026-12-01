import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { RegistrationService } from './registration.service';
import { SaveDraftDto } from './dto/save-draft.dto';
import { SubmitRegistrationDto } from './dto/submit-registration.dto';
import { isKeycloakMode } from '../auth/identity-config';
import { setCustomerSession, setSandboxCustomerSession } from '../auth/session-cookies';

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
    if (isKeycloakMode()) {
      // Keycloak mode: real tokens in httpOnly cookies (TD §4.1 step 3, ADR-0040).
      const tokens = await this.registrationService.openKeycloakSession(dto.email, dto.password);
      if (tokens) setCustomerSession(res, tokens);
    } else {
      setSandboxCustomerSession(res, customer.id);
    }
    return { customerId: customer.id };
  }
}
