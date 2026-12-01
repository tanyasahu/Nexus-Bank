import { ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { ActorType, Customer } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isKeycloakMode } from './identity-config';
import { KeycloakTokens } from './keycloak.client';
import { KeycloakService, resetViaEmailLink } from './keycloak.service';
import { isLegacyCustomer, looksLikeKeycloakId, migrateLegacyIdentity } from './legacy-migration';

/**
 * Login result. Sandbox: today's body (`accessToken` included). Keycloak mode:
 * `session` holds the tokens for the controller's cookies and is never sent
 * in the body (TD §4.2).
 */
export interface LoginResult {
  accessToken?: string;
  expiresInSeconds: number;
  customerId: string;
  activated: boolean;
  session?: KeycloakTokens;
}

/**
 * Login is a pure authentication check, independent of activation status
 * (ADR-0003). It never checks Customer.activated — that gate applies only
 * to banking-feature routes via ActivatedGuard. A logged-in-but-not-
 * activated customer gets a valid session and is expected to be redirected
 * to the onboarding/status screen by the frontend.
 *
 * Sandbox mode (default): this service hashes/compares against
 * Customer.passwordHash directly as a simulated stand-in. Keycloak mode
 * (Module 07 TD §4.2–4.6): the password grant checks credentials, legacy
 * customers migrate on first login, and reset links are emailed by Keycloak.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');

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

  async login(customerIdOrMobile: string, password: string): Promise<LoginResult> {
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

    if (isKeycloakMode()) return this.keycloakLogin(customer, password);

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

  /** TD §4.2: keycloak-mode login. The body carries no tokens; the controller sets them as cookies. */
  private async keycloakLogin(found: Customer | null, password: string): Promise<LoginResult> {
    if (!found) throw new UnauthorizedException('Invalid credentials.');
    const customer = isLegacyCustomer(found) ? await this.migrateLegacy(found, password) : found;

    const tokens = await this.keycloak.keycloak.signIn(customer.email, password);

    if (customer.status === 'CLOSED') {
      await this.keycloak.keycloak.signOut(tokens.refresh_token);
      throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'ACCOUNT_CLOSED', message: 'This account is closed.' });
    }

    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'LOGIN_SUCCESS',
    });

    return { customerId: customer.id, activated: customer.activated, expiresInSeconds: tokens.expires_in, session: tokens };
  }

  /** TD §4.3: legacy sandbox identity → Keycloak user, on the first keycloak-mode login. */
  private async migrateLegacy(customer: Customer, password: string): Promise<Customer> {
    const sub = await migrateLegacyIdentity(this.keycloak.keycloak.client, customer, password);
    const updated = await this.prisma.customer.update({ where: { id: customer.id }, data: { authIdentityId: sub, passwordHash: null } });
    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'IDENTITY_MIGRATED_TO_KEYCLOAK',
      metadata: { previousAuthIdentityId: customer.authIdentityId },
    });
    return updated;
  }

  async logout(customerId: string, refreshToken?: string) {
    if (isKeycloakMode()) await this.keycloak.keycloak.signOut(refreshToken);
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

    if (isKeycloakMode()) return this.keycloakForgotPassword(customer);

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

  /**
   * TD §4.5: Keycloak emails the reset link; no devToken. Legacy customers (no
   * Keycloak user yet, and no password to migrate with) get only the generic
   * message. A delivery failure is logged, not returned, so the response never
   * reveals whether the account exists.
   */
  private async keycloakForgotPassword(customer: Customer) {
    const message = 'If that email or mobile number is registered, a reset link has been sent.';
    if (!looksLikeKeycloakId(customer.authIdentityId)) return { message };
    try {
      await this.keycloak.keycloak.sendPasswordResetEmail(customer.authIdentityId);
    } catch (e) {
      this.logger.warn(`Password reset email failed: ${e instanceof Error ? e.message : 'unexpected error'}`);
      return { message };
    }
    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'PASSWORD_RESET_REQUESTED',
    });
    return { message };
  }

  async resetPassword(token: string, newPassword: string) {
    if (isKeycloakMode()) throw resetViaEmailLink();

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
