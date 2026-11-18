import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminAccountsService } from './admin-accounts.service';

/** TD §5.3. Read-only. */
@Controller('admin/accounts')
@UseGuards(AdminRoleGuard)
export class AdminAccountsController {
  constructor(private readonly accounts: AdminAccountsService) {}

  @Get()
  @RequirePermission('accounts.view')
  list(@Query() q: Record<string, unknown>) {
    return this.accounts.list(q);
  }

  @Get(':id')
  @RequirePermission('accounts.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.detail(id);
  }

  @Get(':id/postings')
  @RequirePermission('accounts.view')
  postings(@Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, unknown>) {
    return this.accounts.postings(id, q);
  }
}
