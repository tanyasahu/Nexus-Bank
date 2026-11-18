import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { AdminContext, adminAudit } from '../../customer-identity/admin-rbac/admin-identity';
import { PERMISSIONS } from '../../customer-identity/admin-rbac/rbac.constants';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdvanceClockDto } from '../banking.dto';
import { SandboxClock } from './sandbox-clock.service';
import { SchedulerService } from './scheduler.service';

/**
 * Admin-only sandbox controls for demos and tests. Not a real-bank feature.
 * Needs `sandbox.control`, which every seeded role holds (ADR-0026 §3, §8).
 * Every call is an admin action and is audited (ADR-0005).
 */
@Controller('sandbox')
@UseGuards(AdminRoleGuard)
@RequirePermission(PERMISSIONS.SANDBOX_CONTROL)
export class SandboxController {
  constructor(
    private readonly clock: SandboxClock,
    private readonly scheduler: SchedulerService,
    private readonly audit: AuditService,
  ) {}

  @Post('clock/advance')
  @HttpCode(200)
  async advance(@Req() req: { admin: AdminContext }, @Body() dto: AdvanceClockDto) {
    const days = dto.days ?? 0;
    const hours = dto.hours ?? 0;
    const ms = (days * 24 + hours) * 60 * 60 * 1000;
    const now = await this.clock.advance(ms);
    await this.audit.write(adminAudit(req.admin, { action: 'SANDBOX_CLOCK_ADVANCED', metadata: { days, hours, now: now.toISOString() } }));
    await this.scheduler.runOnce();
    return { now };
  }

  @Post('run-jobs')
  @HttpCode(200)
  async runJobs(@Req() req: { admin: AdminContext }) {
    await this.scheduler.runOnce();
    const ranAt = this.clock.now();
    await this.audit.write(adminAudit(req.admin, { action: 'SANDBOX_JOBS_RUN', metadata: { ranAt: ranAt.toISOString() } }));
    return { ranAt };
  }
}
