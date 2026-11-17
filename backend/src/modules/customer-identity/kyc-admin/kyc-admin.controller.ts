import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { KycAdminService } from './kyc-admin.service';
import { ApproveDto, RejectDto, RequestInfoDto } from './dto/review-decision.dto';

/** All routes require AdminRoleGuard (technical-design.md §6). */
@Controller('admin/kyc')
@UseGuards(AdminRoleGuard)
export class KycAdminController {
  constructor(private readonly kycAdminService: KycAdminService) {}

  @Get('queue')
  getQueue(@Query('filter') filter?: string) {
    return this.kycAdminService.getQueue(filter);
  }

  @Get(':submissionId')
  getSubmission(@Param('submissionId') submissionId: string) {
    return this.kycAdminService.getSubmission(submissionId);
  }

  @Post(':submissionId/approve')
  approve(@Param('submissionId') submissionId: string, @Body() dto: ApproveDto, @Req() req: any) {
    return this.kycAdminService.approve(submissionId, req.adminId, dto.note);
  }

  @Post(':submissionId/reject')
  reject(@Param('submissionId') submissionId: string, @Body() dto: RejectDto, @Req() req: any) {
    return this.kycAdminService.reject(submissionId, req.adminId, dto.reason);
  }

  @Post(':submissionId/request-info')
  requestInfo(@Param('submissionId') submissionId: string, @Body() dto: RequestInfoDto, @Req() req: any) {
    return this.kycAdminService.requestInfo(submissionId, req.adminId, dto.note);
  }
}
