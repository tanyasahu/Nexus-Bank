import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { adminForRequest } from '../../admin-rbac/admin-identity';

/**
 * Resolves the `x-admin-id` header to a seeded, ACTIVE AdminUser and sets
 * `req.admin = { id, name, roleCode, roleName, permissions }` (ADR-0026 §5–6).
 * A missing header, an unknown name or a SUSPENDED admin gets 403
 * `ADMIN_UNKNOWN`. The id is matched exactly first, then the normalised name.
 *
 * Permissions are checked by the global PermissionGuard against
 * `@RequirePermission(...)`, which also refuses (fails closed) any `/admin/*`
 * or `/sandbox/*` handler without a declared permission.
 *
 * Phase 1: the identity is simulated — a name, not a credential
 * (pre-production checklist §1). The permission model is real.
 */
@Injectable()
export class AdminRoleGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await adminForRequest(this.prisma, context.switchToHttp().getRequest());
    return true;
  }
}
