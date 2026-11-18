import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { AllowAnyAdmin, RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminDashboardService } from './admin-dashboard.service';

/** TD §5.1. */
@Controller('admin')
@UseGuards(AdminRoleGuard)
export class AdminDashboardController {
  constructor(private readonly dashboard: AdminDashboardService) {}

  /** Each count is null without its permission. */
  @Get('nav-counts')
  @AllowAnyAdmin()
  navCounts(@Req() req: { admin: AdminContext }) {
    return this.dashboard.navCounts(req.admin);
  }

  @Get('dashboard')
  @RequirePermission('dashboard.view')
  get(@Req() req: { admin: AdminContext }) {
    return this.dashboard.get(req.admin);
  }
}
