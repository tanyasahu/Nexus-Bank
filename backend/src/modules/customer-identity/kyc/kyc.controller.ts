import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { KycService } from './kyc.service';
import { SaveKycDraftDto } from './dto/save-kyc-draft.dto';
import { SubmitKycDto } from './dto/submit-kyc.dto';

@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Get('status/:customerId')
  getStatus(@Param('customerId') customerId: string) {
    return this.kycService.getStatus(customerId);
  }

  @Post('draft')
  saveDraft(@Body() dto: SaveKycDraftDto) {
    return this.kycService.saveDraft(dto);
  }

  @Post('submit')
  submit(@Body() dto: SubmitKycDto) {
    return this.kycService.submit(dto.customerId);
  }
}
