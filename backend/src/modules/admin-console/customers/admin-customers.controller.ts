import { Controller, Get, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminCustomerViewService } from '../../customer-identity/customer-status/admin-customer.view';
import { AdminCustomersService } from './admin-customers.service';

/**
 * TD §5.2 read side. `POST :id/status` is CustomerStatusController (Backend A).
 * The detail reuses AdminCustomerViewService so it always equals the POST response.
 */
@Controller('admin/customers')
@UseGuards(AdminRoleGuard)
export class AdminCustomersController {
  constructor(
    private readonly customers: AdminCustomersService,
    private readonly view: AdminCustomerViewService,
  ) {}

  @Get()
  @RequirePermission('customers.view')
  list(@Query() q: Record<string, unknown>) {
    return this.customers.list(q);
  }

  @Get(':id')
  @RequirePermission('customers.view')
  detail(@Req() req: { admin: AdminContext }, @Param('id', ParseUUIDPipe) id: string) {
    return this.view.get(req.admin, id);
  }

  @Get(':id/holdings')
  @RequirePermission('customers.view')
  holdings(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.holdings(id);
  }

  @Get(':id/kyc')
  @RequirePermission('customers.view')
  kyc(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.kyc(id);
  }
}
