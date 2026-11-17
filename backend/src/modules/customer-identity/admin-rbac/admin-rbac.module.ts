import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { AdminController } from './admin.controller';
import { PermissionGuard } from './permission.guard';

/**
 * Admin RBAC foundation (ADR-0026, cards-loans-deposits technical-design §9.1):
 * seeded roles/users, `GET /admin/me`, and the global fail-closed
 * PermissionGuard for every `/admin/*` and `/sandbox/*` handler.
 */
@Module({
  controllers: [AdminController],
  providers: [AdminBootstrapService, { provide: APP_GUARD, useClass: PermissionGuard }],
})
export class AdminRbacModule {}
