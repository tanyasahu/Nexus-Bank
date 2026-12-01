import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminLedgerService } from './admin-ledger.service';
import { AdminPaymentsService } from './admin-payments.service';

/** TD §5.4. Read-only. */
@Controller('admin/payments')
@UseGuards(AdminRoleGuard)
export class AdminPaymentsController {
  constructor(private readonly payments: AdminPaymentsService) {}

  @Get()
  @RequirePermission('transactions.view')
  list(@Query() q: Record<string, unknown>) {
    return this.payments.list(q);
  }

  @Get(':id')
  @RequirePermission('transactions.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.detail(id);
  }
}

@Controller('admin/ledger')
@UseGuards(AdminRoleGuard)
export class AdminLedgerController {
  constructor(private readonly ledger: AdminLedgerService) {}

  @Get()
  @RequirePermission('transactions.view')
  list(@Query() q: Record<string, unknown>) {
    return this.ledger.list(q);
  }

  @Get(':id')
  @RequirePermission('transactions.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.detail(id);
  }
}
