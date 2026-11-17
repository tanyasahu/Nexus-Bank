import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { PERMISSIONS } from '../../customer-identity/admin-rbac/rbac.constants';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdvanceClockDto } from '../banking.dto';
import { SandboxClock } from './sandbox-clock.service';
import { SchedulerService } from './scheduler.service';

/**
 * Admin-only sandbox controls for demos and tests. Not a real-bank feature.
 * Needs `sandbox.control`, which every seeded role holds (ADR-0026 §3, §8).
 */
@Controller('sandbox')
@UseGuards(AdminRoleGuard)
@RequirePermission(PERMISSIONS.SANDBOX_CONTROL)
export class SandboxController {
  constructor(
    private readonly clock: SandboxClock,
    private readonly scheduler: SchedulerService,
  ) {}

  @Post('clock/advance')
  @HttpCode(200)
  async advance(@Body() dto: AdvanceClockDto) {
    const ms = ((dto.days ?? 0) * 24 + (dto.hours ?? 0)) * 60 * 60 * 1000;
    const now = await this.clock.advance(ms);
    await this.scheduler.runOnce();
    return { now };
  }

  @Post('run-jobs')
  @HttpCode(200)
  async runJobs() {
    await this.scheduler.runOnce();
    return { ranAt: this.clock.now() };
  }
}
