import { Body, Controller, Get, Post } from '@nestjs/common';
import { KycService } from './kyc.service';
import { SaveKycDraftDto } from './dto/save-kyc-draft.dto';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';

@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Get('status')
  getStatus(@CurrentCustomer() customerId: string) {
    return this.kycService.getStatus(customerId);
  }

  @Get('draft')
  getDraft(@CurrentCustomer() customerId: string) {
    return this.kycService.getDraft(customerId);
  }

  @Post('draft')
  saveDraft(@CurrentCustomer() customerId: string, @Body() dto: SaveKycDraftDto) {
    return this.kycService.saveDraft(customerId, dto);
  }

  @Post('submit')
  submit(@CurrentCustomer() customerId: string) {
    return this.kycService.submit(customerId);
  }
}
