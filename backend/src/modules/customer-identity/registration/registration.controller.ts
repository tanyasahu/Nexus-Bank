import { Body, Controller, Post } from '@nestjs/common';
import { RegistrationService } from './registration.service';
import { SaveDraftDto } from './dto/save-draft.dto';
import { SubmitRegistrationDto } from './dto/submit-registration.dto';

@Controller('registration')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  @Post()
  saveDraft(@Body() dto: SaveDraftDto) {
    return this.registrationService.saveDraft(dto);
  }

  @Post('submit')
  submit(@Body() dto: SubmitRegistrationDto) {
    return this.registrationService.submit(dto);
  }
}
