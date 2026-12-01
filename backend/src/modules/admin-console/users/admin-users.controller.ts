import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, MinLength } from 'class-validator';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AdminContext } from '../../customer-identity/admin-rbac/admin-identity';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminUsersService } from './admin-users.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateAdminUserDto {
  @IsString() name!: string; // NAME_INVALID (422) is the service's, so length is not a 400 here
  @IsString() roleCode!: string;
  // Module 07 TD §7: required in keycloak mode (the service answers 400), ignored in sandbox mode.
  @IsOptional() @IsString() @MinLength(8) initialPassword?: string;
}
export class ReasonDto {
  @Transform(trim) @IsString() @Length(3, 500) reason!: string;
}
export class ChangeRoleDto extends ReasonDto {
  @IsString() roleCode!: string;
}

type AdminReq = { admin: AdminContext };

/** TD §5.10. Every route needs `users.manage`; there is no PUT, PATCH or DELETE (ADR-0030 §2). */
@Controller('admin')
@UseGuards(AdminRoleGuard)
@RequirePermission('users.manage')
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly clock: SandboxClock,
  ) {}

  @Get('roles')
  roles() {
    return this.users.roles();
  }

  @Get('users')
  list(@Query() q: Record<string, unknown>) {
    return this.users.list(q);
  }

  @Post('users')
  create(@Req() req: AdminReq, @Body() dto: CreateAdminUserDto) {
    return this.users.create(req.admin, dto);
  }

  @Post('users/:id/role')
  @HttpCode(200)
  role(@Req() req: AdminReq, @Param('id') id: string, @Body() dto: ChangeRoleDto) {
    return this.users.changeRole(req.admin, id, dto.roleCode, dto.reason);
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  suspend(@Req() req: AdminReq, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.users.suspend(req.admin, id, dto.reason, this.clock.now());
  }

  @Post('users/:id/reactivate')
  @HttpCode(200)
  reactivate(@Req() req: AdminReq, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.users.reactivate(req.admin, id, dto.reason, this.clock.now());
  }
}
