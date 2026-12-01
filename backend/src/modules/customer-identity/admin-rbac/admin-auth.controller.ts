import { Body, Controller, Get, HttpCode, Logger, NotFoundException, Post, Req, Res } from '@nestjs/common';
import { IsNotEmpty, IsString } from 'class-validator';
import { Request, Response } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { coded, identityUnavailable } from '../auth/identity-errors';
import { identityMode, isKeycloakMode, keycloakSettings, smsOtpMode } from '../auth/identity-config';
import { KeycloakClient, KeycloakError, realmRoles } from '../auth/keycloak.client';
import { ADMIN_REFRESH_COOKIE, clearAdminSession, setAdminSession } from '../auth/session-cookies';
import { AdminContext, adminAudit, adminForRequest, adminUnknown, resolveAdmin } from './admin-identity';
import { PublicAdminRoute } from './require-permission.decorator';

export class AdminLoginDto {
  @IsString() @IsNotEmpty() username!: string;
  @IsString() @IsNotEmpty() password!: string;
}

const signinFailed = () => coded(401, 'ADMIN_SIGNIN_FAILED', 'Wrong username or password.');

/** Same body as `GET /admin/me`. */
const meBody = (a: AdminContext) => ({ id: a.id, name: a.name, role: { code: a.roleCode, name: a.roleName }, permissions: a.permissions });

/**
 * Keycloak-mode admin sign-in/sign-out (Module 07 TD §7, ADR-0039 §6). Both
 * are `@PublicAdminRoute()`: the global PermissionGuard lets them through
 * without a resolved admin, because they establish or end the session.
 * In sandbox mode admins still pick a name (`x-admin-id`), so login is 404.
 */
@Controller('admin/auth')
export class AdminAuthController {
  private readonly logger = new Logger('AdminAuth');

  constructor(
    private readonly kc: KeycloakClient,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @PublicAdminRoute()
  async login(@Body() dto: AdminLoginDto, @Res({ passthrough: true }) res: Response) {
    if (!isKeycloakMode()) throw new NotFoundException('Admin password sign-in is only available in keycloak mode.');

    let tokens;
    try {
      tokens = await this.kc.passwordGrant(dto.username, dto.password);
    } catch (e) {
      if (e instanceof KeycloakError && (e.error === 'invalid_grant' || e.status === 401)) throw signinFailed();
      this.logger.warn(`Admin password grant failed: ${e instanceof KeycloakError ? e.message : 'unexpected error'}`);
      throw identityUnavailable();
    }

    const refuse = async (err: Error) => {
      await this.kc.endSession(tokens.refresh_token).catch(() => undefined);
      return err;
    };

    let sub: string;
    try {
      const token = await this.kc.verifyAccessToken(tokens.access_token);
      if (!realmRoles(token).includes(keycloakSettings().adminRole)) throw await refuse(signinFailed());
      sub = token.sub;
    } catch (e) {
      if (e instanceof Error && 'getStatus' in e) throw e;
      throw await refuse(signinFailed());
    }

    const user = await this.prisma.adminUser.findUnique({ where: { authIdentityId: sub } });
    if (!user) throw await refuse(signinFailed());
    if (user.status !== 'ACTIVE') throw await refuse(adminUnknown());

    const admin = await resolveAdmin(this.prisma, undefined, sub);
    setAdminSession(res, tokens);
    await this.audit.write(adminAudit(admin, { action: 'ADMIN_LOGIN' }));
    return meBody(admin);
  }

  @Post('logout')
  @HttpCode(200)
  @PublicAdminRoute()
  async logout(@Req() req: Request & { admin?: AdminContext; adminAuthId?: string }, @Res({ passthrough: true }) res: Response) {
    if (!isKeycloakMode()) return { success: true };

    // Audit only when the session still identifies an admin; sign-out always succeeds.
    const admin = await adminForRequest(this.prisma, req as never).catch(() => null);
    const refresh: string | undefined = req.cookies?.[ADMIN_REFRESH_COOKIE];
    if (refresh) await this.kc.endSession(refresh).catch(() => undefined);
    clearAdminSession(res);
    if (admin) await this.audit.write(adminAudit(admin, { action: 'ADMIN_LOGOUT' }));
    return { success: true };
  }
}

/** Public: which identity and SMS modes are on, so the UI can pick its screens (TD §7, §9). */
@Controller('auth')
export class AuthConfigController {
  @Get('config')
  config() {
    return { identityProvider: identityMode(), smsOtpProvider: smsOtpMode() };
  }
}
