import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

export const SESSION_COOKIE_NAME = 'nexus_session';

/**
 * Phase 1 session: an httpOnly cookie whose value is the Customer id
 * directly. This is a simulated stand-in for real Keycloak/OIDC session
 * verification (see auth/keycloak.service.ts) — there is no signature or
 * expiry check here, which is acceptable only because Phase 1 is a sandbox
 * with no real funds or real PII. A production build must replace this
 * with verified session tokens before going anywhere near real customer
 * data.
 *
 * Populates `req.customerId` from the cookie so controllers/guards never
 * have to accept it from the client body/params (ADR-0001/0003 — the
 * frontend must never be trusted to say who it is on every call).
 */
@Injectable()
export class SessionMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    const customerId = req.cookies?.[SESSION_COOKIE_NAME];
    if (customerId) {
      (req as any).customerId = customerId;
    }
    next();
  }
}
