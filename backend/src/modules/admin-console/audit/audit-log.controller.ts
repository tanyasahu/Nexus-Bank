import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AuditLogService } from './audit-log.service';

/**
 * TD §5.11. Read-only: there is no PUT, PATCH or DELETE and there never will be (ADR-0031 §2).
 * Static paths only, so no route order issue.
 */
@Controller('admin/audit-log')
@UseGuards(AdminRoleGuard)
export class AuditLogController {
  constructor(private readonly log: AuditLogService) {}

  @Get()
  @RequirePermission('audit.view')
  list(@Query() q: Record<string, unknown>) {
    return this.log.list(q);
  }

  @Get('actions')
  @RequirePermission('audit.view')
  actions() {
    return this.log.actions();
  }

  @Get('export.csv')
  @RequirePermission('audit.export')
  async export(@Req() req: { admin: AdminContext }, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const r = await this.log.exportCsv(req.admin, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
    if (r.truncated) res.setHeader('X-Export-Truncated', 'true');
    res.status(200).send(r.text);
  }
}
