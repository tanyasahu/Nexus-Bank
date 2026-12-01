import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAuthController, AuthConfigController } from './admin-auth.controller';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { AdminController } from './admin.controller';
import { PermissionGuard } from './permission.guard';

/**
 * Admin RBAC foundation (ADR-0026, cards-loans-deposits technical-design §9.1):
 * seeded roles/users, `GET /admin/me`, and the global fail-closed
 * PermissionGuard for every `/admin/*` and `/sandbox/*` handler. Module 07
 * adds keycloak-mode admin sign-in/out and the public `GET /auth/config`.
 */
@Module({
  imports: [AuditModule, AuthModule],
  controllers: [AdminController, AdminAuthController, AuthConfigController],
  providers: [AdminBootstrapService, { provide: APP_GUARD, useClass: PermissionGuard }],
})
export class AdminRbacModule {}
