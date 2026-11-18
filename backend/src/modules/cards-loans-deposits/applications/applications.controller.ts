import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { IdempotencyService, requireIdempotencyKey } from '../../banking/common/idempotency.service';
import { ApplicationAdminService, ListQuery } from './application-admin.service';
import { ApplicationsService } from './applications.service';

/** Note is validated by the service (422 NOTE_REQUIRED, not 400), so it is optional here. */
export class DecisionDto {
  @IsOptional() @IsString() note?: string;
}
export class ApproveDto extends DecisionDto {
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) creditLimitPaise?: number;
}

/** TD §5.3 customer reads (loans and cards). */
@Controller('applications')
@UseGuards(ActivatedGuard)
export class ApplicationsController {
  constructor(private readonly apps: ApplicationsService) {}

  @Get()
  list(@CurrentCustomer() customerId: string) {
    return this.apps.list(customerId);
  }

  @Get(':id')
  get(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.get(customerId, id);
  }
}

type AdminReq = { admin: AdminContext };

/** TD §5.6 admin review: any-of permission, then per-type scoping in the service. */
@Controller('admin/applications')
@UseGuards(AdminRoleGuard)
@RequirePermission('loans.approve', 'cards.approve')
export class AdminApplicationsController {
  constructor(
    private readonly review: ApplicationAdminService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  list(@Req() req: AdminReq, @Query() q: ListQuery) {
    return this.review.list(req.admin, q);
  }

  @Get(':id')
  get(@Req() req: AdminReq, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.get(req.admin, id);
  }

  @Post(':id/start-review')
  @HttpCode(200)
  startReview(@Req() req: AdminReq, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.startReview(req.admin, id);
  }

  /** Idempotency scoped to admin:<AdminUser.id> (ADR-0021 §3). */
  @Post(':id/approve')
  @HttpCode(200)
  approve(@Req() req: AdminReq, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto, @Headers('idempotency-key') idem?: string) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(`admin:${req.admin.id}`, key, `admin-approve:${id}`, () => this.review.approve(req.admin, id, dto));
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@Req() req: AdminReq, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Headers('idempotency-key') idem?: string) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(`admin:${req.admin.id}`, key, `admin-decline:${id}`, () => this.review.decline(req.admin, id, dto));
  }
}
