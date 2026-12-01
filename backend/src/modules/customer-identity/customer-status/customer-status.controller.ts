import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { CustomerStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, Length } from 'class-validator';
import { IdempotencyService, requireIdempotencyKey } from '../../banking/common/idempotency.service';
import { AdminContext } from '../admin-rbac/admin-identity';
import { RequirePermission } from '../admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { AdminCustomerViewService } from './admin-customer.view';
import { CustomerStatusService } from './customer-status.service';

export class ChangeStatusDto {
  @IsEnum(CustomerStatus) toStatus!: CustomerStatus;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 500)
  reason!: string;
}

/** TD §5.2. Service-level refinement: CLOSED needs customers.close, other targets customers.status (§4.3). */
@Controller('admin/customers')
@UseGuards(AdminRoleGuard)
export class CustomerStatusController {
  constructor(
    private readonly status: CustomerStatusService,
    private readonly view: AdminCustomerViewService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('customers.status', 'customers.close')
  change(
    @Req() req: { admin: AdminContext },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeStatusDto,
    @Headers('idempotency-key') idem?: string,
  ) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(`admin:${req.admin.id}`, key, `admin-customer-status:${id}`, async () => {
      const r = await this.status.change(req.admin, id, dto.toStatus, dto.reason);
      return { ...(await this.view.get(req.admin, id)), ...(r.closed ? { closed: r.closed } : {}) };
    });
  }
}
