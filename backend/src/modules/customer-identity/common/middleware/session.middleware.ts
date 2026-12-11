import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PrismaService } from '../../../../prisma/prisma.service';
import { isKeycloakMode, keycloakSettings } from '../../auth/identity-config';
import { KeycloakClient, realmRoles, VerifiedToken } from '../../auth/keycloak.client';
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_SESSION_COOKIE,
  clearAdminSession,
  clearCustomerSession,
  REFRESH_COOKIE,
  SESSION_COOKIE,
  SessionTokens,
  setAdminSession,
  setCustomerSession,
} from '../../auth/session-cookies';

export const SESSION_COOKIE_NAME = SESSION_COOKIE;

/**
 * Populates `req.customerId` (and, in keycloak mode, `req.adminAuthId`) from
 * cookies so controllers/guards never accept identity from the client body
 * (ADR-0001/0003).
 *
 * Sandbox mode (default): the `nexus_session` cookie value IS the customer id,
 * unsigned — a simulated stand-in acceptable only in the Phase 1 sandbox.
 *
 * Keycloak mode (ADR-0040, Module 07 TD §6.2/§6.3): the cookies hold Keycloak
 * tokens, verified on every request against the realm JWKS. An expired access
 * token is refreshed once and both cookies rewritten; any other failure clears
 * the cookies and the request continues anonymous. It never throws: guards
 * answer 401/403 as before.
 */
@Injectable()
export class SessionMiddleware implements NestMiddleware {
  private readonly logger = new Logger('SessionMiddleware');

  constructor(
    private readonly kc: KeycloakClient,
    private readonly prisma: PrismaService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction) {
    if (!isKeycloakMode()) {
      const customerId = req.cookies?.[SESSION_COOKIE_NAME];
      if (customerId) {
        (req as any).customerId = customerId;
      }
      return next();
    }

    try {
      await this.customerSession(req, res);
    } catch {
      this.logger.warn('Customer session lookup failed; continuing anonymous.');
    }
    try {
      await this.adminSession(req, res);
    } catch {
      this.logger.warn('Admin session lookup failed; continuing anonymous.');
    }
    next();
  }

  private async customerSession(req: Request, res: Response) {
    const token = await this.verified(req, res, SESSION_COOKIE, REFRESH_COOKIE, setCustomerSession, clearCustomerSession);
    if (!token) return;
    const customer = await this.prisma.customer.findUnique({ where: { authIdentityId: token.sub }, select: { id: true } });
    if (customer) (req as any).customerId = customer.id;
  }

  private async adminSession(req: Request, res: Response) {
    const token = await this.verified(req, res, ADMIN_SESSION_COOKIE, ADMIN_REFRESH_COOKIE, setAdminSession, clearAdminSession);
    if (!token) return;
    if (!realmRoles(token).includes(keycloakSettings().adminRole)) {
      clearAdminSession(res);
      return;
    }
    (req as any).adminAuthId = token.sub;
  }

  /** TD §6.2 steps 1, 3, 4 for one cookie pair. Returns the verified token, or null. */
  private async verified(
    req: Request,
    res: Response,
    accessName: string,
    refreshName: string,
    set: (res: Response, t: SessionTokens) => void,
    clear: (res: Response) => void,
  ): Promise<VerifiedToken | null> {
    const access: string | undefined = req.cookies?.[accessName];
    const refresh: string | undefined = req.cookies?.[refreshName];
    // Diagnostics only (no token or cookie values are ever logged): why a request
    // with a session ends up anonymous.
    const where = `${req.method} ${req.originalUrl}`;
    if (!access) {
      if (refresh) {
        this.logger.warn(`${accessName} missing but ${refreshName} present; clearing both cookies (${where})`);
        clear(res);
      }
      return null;
    }
    try {
      return await this.kc.verifyAccessToken(access);
    } catch (e) {
      const code = (e as { code?: string })?.code ?? (e as Error)?.name ?? 'unknown';
      if (code === 'ERR_JWT_EXPIRED' && refresh) {
        try {
          const tokens = await this.kc.refreshGrant(refresh);
          const token = await this.kc.verifyAccessToken(tokens.access_token);
          set(res, tokens);
          return token;
        } catch (re) {
          this.logger.warn(`${accessName} expired and refresh failed (${(re as { code?: string })?.code ?? (re as Error)?.name ?? 'unknown'}); clearing (${where})`);
        }
      } else {
        this.logger.warn(`${accessName} failed verification (${code}, refresh cookie ${refresh ? 'present' : 'absent'}); clearing (${where})`);
      }
      clear(res);
      return null;
    }
  }
}
