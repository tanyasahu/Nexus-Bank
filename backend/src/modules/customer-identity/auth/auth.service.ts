import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { ActorType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { KeycloakService } from './keycloak.service';

/**
 * Login is a pure authentication check, independent of activation status
 * (ADR-0003). It never checks Customer.activated — that gate applies only
 * to banking-feature routes via ActivatedGuard. A logged-in-but-not-
 * activated customer gets a valid session and is expected to be redirected
 * to the onboarding/status screen by the frontend.
 *
 * Phase 1 note: real credential verification against Keycloak is out of
 * scope (see KeycloakService) — this service hashes/compares against
 * Customer.passwordHash directly as a simulated stand-in.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly keycloak: KeycloakService,
  ) {}

  private hash(password: string): string {
    // SIMULATED credential storage for Phase 1 only — a real build would
    // never do this in NestJS; Keycloak would own password hashing
    // entirely. sha256 here is for sandbox demo determinism, not security.
    return crypto.createHash('sha256').update(password).digest('hex');
  }

  async login(customerIdOrMobile: string, password: string) {
    // Customer ID is shown with spaces in the design ("NX 8842 1937").
    const customerNumber = customerIdOrMobile.replace(/\s/g, '').toUpperCase();
    const customer = await this.prisma.customer.findFirst({
      where: {
        OR: [
          { id: customerIdOrMobile },
          { customerNumber },
          { mobile: customerIdOrMobile },
          { email: customerIdOrMobile },
        ],
      },
    });

    if (!customer || customer.passwordHash !== this.hash(password)) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    // After the password check, so a wrong password never reveals the status (TD §6.4).
    if (customer.status === 'CLOSED') {
      throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'ACCOUNT_CLOSED', message: 'This account is closed.' });
    }

    const session = await this.keycloak.issueSession(customer.authIdentityId);

    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'LOGIN_SUCCESS',
    });

    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      customerId: customer.id,
      activated: customer.activated,
    };
  }

  async logout(customerId: string) {
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'LOGOUT',
    });
    return { success: true };
  }

  async forgotPassword(emailOrMobile: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { OR: [{ email: emailOrMobile }, { mobile: emailOrMobile }] },
    });

    // Generic response regardless of whether a match was found, to avoid
    // account enumeration (ADR-0006 §2 non-leaky-error precedent applied
    // here too).
    if (!customer) {
      return { message: 'If that email or mobile number is registered, a reset link has been sent.' };
    }

    const { token } = await this.keycloak.requestPasswordReset(emailOrMobile);

    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'PASSWORD_RESET_REQUESTED',
    });

    // SIMULATED: in Phase 1 the token is returned directly instead of
    // emailed/texted, since there is no real email/SMS provider wired up.
    return { message: 'If that email or mobile number is registered, a reset link has been sent.', devToken: token };
  }

  async resetPassword(token: string, newPassword: string) {
    // SIMULATED token validation: Phase 1 has no real token store tied to
    // KeycloakService.requestPasswordReset's output, so any non-empty token
    // of the expected shape is accepted in this stub pass. A real
    // implementation must validate token identity + expiry server-side.
    if (!token.startsWith('sim-reset-')) {
      throw new UnauthorizedException('Invalid or expired reset token.');
    }

    await this.keycloak.resetPassword(token, newPassword);

    return { message: 'Password updated.' };
  }
}
