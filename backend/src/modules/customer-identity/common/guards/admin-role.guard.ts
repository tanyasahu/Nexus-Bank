import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

/**
 * Checks for the admin role claim on the request.
 *
 * Phase 1 note: real Keycloak/OIDC role-claim extraction (JWT verification,
 * realm-role mapping, etc.) is out of scope for this pass — see
 * auth/keycloak.service.ts for the same stub boundary. For now this reads
 * a simulated claim the caller is expected to set (e.g. via an `x-admin`
 * header or `req.adminId` populated by test/dev middleware), so the guard's
 * shape and all `/admin/*` routes that depend on it (technical-design.md
 * §6) are real and enforced, even though the identity source is a stub.
 */
@Injectable()
export class AdminRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const adminId: string | undefined = req.adminId ?? req.headers['x-admin-id'];

    if (!adminId) {
      throw new ForbiddenException('Admin role required for this action.');
    }

    req.adminId = adminId;
    return true;
  }
}
