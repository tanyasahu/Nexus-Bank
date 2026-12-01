import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { coded, identityUnavailable } from './identity-errors';
import { frontendUrl, isKeycloakMode } from './identity-config';
import { KeycloakClient, KeycloakError, KeycloakTokens } from './keycloak.client';

export interface IdentityProfile {
  firstName: string;
  lastName: string;
}

/**
 * Interface every identity provider satisfies (ADR-0001). Credential checks,
 * token issuance and password reset are identity-provider concerns.
 */
export interface IIdentityProviderService {
  createIdentity(email: string, mobile: string, password: string, profile?: IdentityProfile): Promise<string>;
  verifyCredentials(identifier: string, password: string): Promise<string | null>;
  issueSession(authIdentityId: string): Promise<{ accessToken: string; expiresInSeconds: number }>;
  requestPasswordReset(identifier: string): Promise<{ token: string }>;
  resetPassword(token: string, newPassword: string): Promise<boolean>;
}

/**
 * SANDBOX (IDENTITY_PROVIDER=sandbox, the default). Simulates Keycloak:
 * passwords are checked against Customer.passwordHash in auth.service.ts,
 * sessions are the customer id. Behaviour unchanged from Phase 1.
 */
export class SandboxIdentityProvider implements IIdentityProviderService {
  async createIdentity(_email: string, _mobile: string, _password: string, _profile?: IdentityProfile): Promise<string> {
    // SIMULATED: mint a plausible-looking id so Customer.authIdentityId has
    // something to point at.
    return `sim-auth-${crypto.randomUUID()}`;
  }

  async verifyCredentials(_identifier: string, _password: string): Promise<string | null> {
    // SIMULATED: in sandbox mode credential checks happen in auth.service.ts
    // against Customer.passwordHash.
    throw new Error(
      'KeycloakService.verifyCredentials is a Phase 1 stub — credential checks are simulated in auth.service.ts.',
    );
  }

  async issueSession(authIdentityId: string): Promise<{ accessToken: string; expiresInSeconds: number }> {
    // SIMULATED session token — not a real signed JWT.
    return {
      accessToken: `sim-token-${authIdentityId}-${Date.now()}`,
      expiresInSeconds: 3600,
    };
  }

  async requestPasswordReset(_identifier: string): Promise<{ token: string }> {
    // SIMULATED reset token, returned to the UI as devToken.
    return { token: `sim-reset-${crypto.randomUUID()}` };
  }

  async resetPassword(_token: string, _newPassword: string): Promise<boolean> {
    // SIMULATED — see auth.service.ts.
    return true;
  }
}

const EMAIL_LINK_LIFESPAN_S = 86400;

export const emailDeliveryUnavailable = () =>
  coded(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'We couldn’t send the email right now. Please try again in a few minutes.');

export const resetViaEmailLink = () => coded(400, 'RESET_VIA_EMAIL_LINK', 'Use the link in the email we sent to set a new password.');

/**
 * KEYCLOAK (IDENTITY_PROVIDER=keycloak; ADR-0039). Real users, passwords,
 * tokens and action emails through KeycloakClient. Maps Keycloak failures to
 * the project's 4xx/503 shape. Never logs passwords, secrets or tokens.
 */
@Injectable()
export class KeycloakIdentityProvider implements IIdentityProviderService {
  private readonly logger = new Logger('KeycloakIdentity');

  constructor(readonly client: KeycloakClient) {}

  private unavailable(op: string, e: unknown) {
    this.logger.warn(`Keycloak ${op} failed: ${e instanceof KeycloakError ? e.message : 'unexpected error'}`);
    return identityUnavailable();
  }

  /** TD §4.1: 409 → generic in-use message (ADR-0006), 400 → Keycloak's policy message. */
  async createIdentity(email: string, mobile: string, password: string, profile?: IdentityProfile): Promise<string> {
    try {
      return await this.client.createUser({
        username: email,
        email,
        firstName: profile?.firstName,
        lastName: profile?.lastName,
        enabled: true,
        emailVerified: false,
        attributes: { mobile: [mobile] },
        credentials: [{ type: 'password', value: password, temporary: false }],
      });
    } catch (e) {
      if (e instanceof KeycloakError && e.status === 409) throw new BadRequestException('This email or mobile number is already in use.');
      if (e instanceof KeycloakError && e.status === 400) throw new BadRequestException(e.description ?? 'This password does not meet the password policy.');
      throw this.unavailable('createUser', e);
    }
  }

  /** Password grant. Wrong password or disabled account → 401 "Invalid credentials.". */
  async signIn(username: string, password: string): Promise<KeycloakTokens> {
    try {
      return await this.client.passwordGrant(username, password);
    } catch (e) {
      if (e instanceof KeycloakError && (e.error === 'invalid_grant' || e.status === 401)) throw new UnauthorizedException('Invalid credentials.');
      throw this.unavailable('password grant', e);
    }
  }

  /** Revokes the session; errors are ignored (TD §4.6). */
  async signOut(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    try {
      await this.client.endSession(refreshToken);
    } catch (e) {
      this.logger.warn(`Keycloak end-session failed: ${e instanceof KeycloakError ? e.message : 'unexpected error'}`);
    }
  }

  async verifyCredentials(identifier: string, password: string): Promise<string | null> {
    try {
      const t = await this.client.passwordGrant(identifier, password);
      return (await this.client.verifyAccessToken(t.access_token)).sub;
    } catch (e) {
      if (e instanceof KeycloakError && e.error === 'invalid_grant') return null;
      throw this.unavailable('password grant', e);
    }
  }

  /** Not used in keycloak mode: sessions come from `signIn` (the password grant). */
  async issueSession(_authIdentityId: string): Promise<{ accessToken: string; expiresInSeconds: number }> {
    throw new Error('Keycloak sessions are issued by the password grant (signIn), not by issueSession.');
  }

  /** Not used in keycloak mode: the reset link is emailed (`sendPasswordResetEmail`). */
  async requestPasswordReset(_identifier: string): Promise<{ token: string }> {
    throw resetViaEmailLink();
  }

  async resetPassword(_token: string, _newPassword: string): Promise<boolean> {
    throw resetViaEmailLink();
  }

  /** TD §4.4: VERIFY_EMAIL action email, link back to the verify-email screen. */
  async sendVerifyEmail(sub: string): Promise<void> {
    try {
      await this.client.executeActionsEmail(sub, ['VERIFY_EMAIL'], {
        redirectUri: `${frontendUrl()}/onboarding/verify-email?returned=1`,
        lifespan: EMAIL_LINK_LIFESPAN_S,
      });
    } catch (e) {
      this.logger.warn(`Keycloak verify-email send failed: ${e instanceof KeycloakError ? e.message : 'unexpected error'}`);
      throw emailDeliveryUnavailable();
    }
  }

  async isEmailVerified(sub: string): Promise<boolean> {
    try {
      return (await this.client.getUser(sub)).emailVerified === true;
    } catch (e) {
      throw this.unavailable('getUser', e);
    }
  }

  /** TD §4.5: UPDATE_PASSWORD action email, link back to /login. */
  async sendPasswordResetEmail(sub: string): Promise<void> {
    await this.client.executeActionsEmail(sub, ['UPDATE_PASSWORD'], { redirectUri: `${frontendUrl()}/login`, lifespan: EMAIL_LINK_LIFESPAN_S });
  }
}

/**
 * The injected identity provider (ADR-0001 seam). Delegates to the sandbox or
 * Keycloak implementation by `identityMode()`, read on every call. Keycloak-
 * only flows use `keycloak` directly.
 */
@Injectable()
export class KeycloakService implements IIdentityProviderService {
  readonly sandbox = new SandboxIdentityProvider();

  constructor(readonly keycloak: KeycloakIdentityProvider) {}

  provider(): IIdentityProviderService {
    return isKeycloakMode() ? this.keycloak : this.sandbox;
  }

  createIdentity(email: string, mobile: string, password: string, profile?: IdentityProfile) {
    return this.provider().createIdentity(email, mobile, password, profile);
  }

  verifyCredentials(identifier: string, password: string) {
    return this.provider().verifyCredentials(identifier, password);
  }

  issueSession(authIdentityId: string) {
    return this.provider().issueSession(authIdentityId);
  }

  requestPasswordReset(identifier: string) {
    return this.provider().requestPasswordReset(identifier);
  }

  resetPassword(token: string, newPassword: string) {
    return this.provider().resetPassword(token, newPassword);
  }
}
