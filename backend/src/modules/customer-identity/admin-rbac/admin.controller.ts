import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { AdminContext } from './admin-identity';
import { AllowAnyAdmin } from './require-permission.decorator';

/** Admin identity (ADR-0026 §5; cards-loans-deposits technical-design §5.6). */
@Controller('admin')
@UseGuards(AdminRoleGuard)
export class AdminController {
  /** Lets the sign-in page reject an unknown name at once, and the console hide menus. */
  @Get('me')
  @AllowAnyAdmin()
  me(@Req() req: { admin: AdminContext }) {
    const a = req.admin;
    return { id: a.id, name: a.name, role: { code: a.roleCode, name: a.roleName }, permissions: a.permissions };
  }
}
