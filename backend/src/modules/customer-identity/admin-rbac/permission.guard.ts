import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../../prisma/prisma.service';
import { adminForRequest, permissionDenied } from './admin-identity';
import { ANY_ADMIN, PUBLIC_ADMIN_ROUTE, REQUIRED_PERMISSIONS } from './require-permission.decorator';

const ADMIN_PATH = /^\/?(admin|sandbox)(\/|$)/;

const controllerPaths = (ctx: ExecutionContext): string[] => {
  const p = Reflect.getMetadata(PATH_METADATA, ctx.getClass()) as string | string[] | undefined;
  return p === undefined ? [] : Array.isArray(p) ? p : [p];
};

/**
 * Global guard (APP_GUARD) for every `/admin/*` and `/sandbox/*` handler
 * (ADR-0026 §6, TD §9.1 item 3):
 *  1. resolves the admin (403 ADMIN_UNKNOWN), so it doesn't depend on
 *     controller guard order;
 *  2. requires `@RequirePermission(...)` (any-of) or `@AllowAnyAdmin()` —
 *     a handler with neither is refused (fail closed);
 *  3. 403 PERMISSION_DENIED if the admin's role holds none of them.
 * Non-admin routes pass straight through.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest();
    const isAdminRoute = controllerPaths(ctx).some((p) => ADMIN_PATH.test(p)) || ADMIN_PATH.test(String(req.path ?? ''));
    if (!isAdminRoute) return true;

    // Admin sign-in/sign-out only (TD §6.3): they run before an admin session exists.
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ADMIN_ROUTE, [ctx.getHandler(), ctx.getClass()])) return true;
    const admin = await adminForRequest(this.prisma, req);
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(ANY_ADMIN, targets)) return true;
    const required = this.reflector.getAllAndOverride<string[] | undefined>(REQUIRED_PERMISSIONS, targets);
    if (!required?.length) throw permissionDenied('This admin route declares no permission, so it is closed.');
    if (!required.some((p) => admin.permissions.includes(p))) throw permissionDenied();
    return true;
  }
}
