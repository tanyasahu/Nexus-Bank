import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminLoansService } from './admin-loans.service';

/** TD §5.6. Read-only. `aging` is declared before `:id`. */
@Controller('admin/loans')
@UseGuards(AdminRoleGuard)
export class AdminLoansController {
  constructor(private readonly loans: AdminLoansService) {}

  @Get()
  @RequirePermission('loans.view')
  list(@Query() q: Record<string, unknown>) {
    return this.loans.list(q);
  }

  @Get('aging')
  @RequirePermission('loans.view')
  aging() {
    return this.loans.aging();
  }

  @Get(':id')
  @RequirePermission('loans.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.loans.detail(id);
  }
}
