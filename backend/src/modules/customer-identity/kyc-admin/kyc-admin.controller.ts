import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { AdminContext } from '../admin-rbac/admin-identity';
import { PERMISSIONS } from '../admin-rbac/rbac.constants';
import { RequirePermission } from '../admin-rbac/require-permission.decorator';
import { KycAdminService } from './kyc-admin.service';
import { ApproveDto, RejectDto, RequestInfoDto } from './dto/review-decision.dto';

type AdminRequest = { admin: AdminContext };

/**
 * All routes need a seeded admin holding `kyc.review` (ADR-0026 §8). Shapes: Module 06 TD §5.8.
 * The static `queue` route is declared before `:submissionId`.
 */
@Controller('admin/kyc')
@UseGuards(AdminRoleGuard)
@RequirePermission(PERMISSIONS.KYC_REVIEW)
export class KycAdminController {
  constructor(private readonly kycAdminService: KycAdminService) {}

  @Get('queue')
  getQueue(@Query() q: Record<string, unknown>) {
    return this.kycAdminService.getQueue(q);
  }

  @Get(':submissionId')
  getSubmission(@Param('submissionId', ParseUUIDPipe) submissionId: string) {
    return this.kycAdminService.getSubmission(submissionId);
  }

  @Post(':submissionId/approve')
  approve(@Param('submissionId', ParseUUIDPipe) submissionId: string, @Body() dto: ApproveDto, @Req() req: AdminRequest) {
    return this.kycAdminService.approve(submissionId, req.admin, dto.note);
  }

  @Post(':submissionId/reject')
  reject(@Param('submissionId', ParseUUIDPipe) submissionId: string, @Body() dto: RejectDto, @Req() req: AdminRequest) {
    return this.kycAdminService.reject(submissionId, req.admin, dto.reason);
  }

  @Post(':submissionId/request-info')
  requestInfo(@Param('submissionId', ParseUUIDPipe) submissionId: string, @Body() dto: RequestInfoDto, @Req() req: AdminRequest) {
    return this.kycAdminService.requestInfo(submissionId, req.admin, dto.note);
  }
}
