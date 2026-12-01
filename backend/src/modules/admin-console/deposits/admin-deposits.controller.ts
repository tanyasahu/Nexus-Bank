import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminDepositsService } from './admin-deposits.service';

/** TD §5.7. Read-only. */
@Controller('admin/deposits')
@UseGuards(AdminRoleGuard)
export class AdminDepositsController {
  constructor(private readonly deposits: AdminDepositsService) {}

  @Get()
  @RequirePermission('deposits.view')
  list(@Query() q: Record<string, unknown>) {
    return this.deposits.list(q);
  }

  @Get(':id')
  @RequirePermission('deposits.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.deposits.detail(id);
  }
}
