import { SetMetadata } from '@nestjs/common';
import { Permission } from './rbac.constants';

export const REQUIRED_PERMISSIONS = 'admin:requiredPermissions';
export const ANY_ADMIN = 'admin:anyAdmin';

/**
 * The admin must hold at least ONE of the listed permissions (any-of,
 * ADR-0026 §6). Applies to a handler, or to every handler of a controller.
 * `/admin/*` and `/sandbox/*` handlers without it are refused (fail closed).
 */
export const RequirePermission = (...permissions: [Permission, ...Permission[]]) => SetMetadata(REQUIRED_PERMISSIONS, permissions);

/**
 * Explicitly allows any resolved (seeded, ACTIVE) admin, with no permission.
 * Used only by `GET /admin/me` (TD §5.6). It is a declaration, so the
 * fail-closed rule still catches a handler that has neither decorator.
 */
export const AllowAnyAdmin = () => SetMetadata(ANY_ADMIN, true);

export const PUBLIC_ADMIN_ROUTE = 'admin:publicRoute';

/**
 * Lets an `/admin/*` handler run with no resolved admin: only the keycloak-mode
 * sign-in and sign-out (Module 07 TD §6.3), which exist to establish or end
 * the admin session. Nothing else may use it.
 */
export const PublicAdminRoute = () => SetMetadata(PUBLIC_ADMIN_ROUTE, true);
