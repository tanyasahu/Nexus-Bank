import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * Interface a real Keycloak/OIDC-backed implementation must satisfy.
 * Credential checks, token issuance, and password reset are identity-
 * provider concerns per ADR-0001 — this module never implements them
 * itself, it only depends on this interface.
 */
export interface IIdentityProviderService {
  createIdentity(email: string, mobile: string, password: string): Promise<string>;
  verifyCredentials(identifier: string, password: string): Promise<string | null>;
  issueSession(authIdentityId: string): Promise<{ accessToken: string; expiresInSeconds: number }>;
  requestPasswordReset(identifier: string): Promise<{ token: string }>;
  resetPassword(token: string, newPassword: string): Promise<boolean>;
}

/**
 * STUB. Phase 1 scope explicitly excludes real identity-provider
 * integration (see CLAUDE.md, ADR-0001) — this class simulates Keycloak's
 * behavior in-memory/via the Customer.passwordHash column so the rest of
 * the auth flow (controllers, DTOs, guards) is real and testable, without
 * ever making a real Keycloak/OIDC call.
 *
 * Replacing this with a real implementation of IIdentityProviderService
 * (e.g. using the Keycloak Admin REST API + OIDC token endpoint) is the
 * only change needed to wire up real Keycloak — nothing else in auth/
 * should need to change.
 */
@Injectable()
export class KeycloakService implements IIdentityProviderService {
  async createIdentity(_email: string, _mobile: string, _password: string): Promise<string> {
    // SIMULATED: a real implementation would create a Keycloak user via the
    // Admin REST API and return its `sub` claim. Here we just mint a
    // plausible-looking id so Customer.authIdentityId has something to
    // point at.
    return `sim-auth-${crypto.randomUUID()}`;
  }

  async verifyCredentials(_identifier: string, _password: string): Promise<string | null> {
    // SIMULATED: real credential verification happens in auth.service.ts
    // against Customer.passwordHash for this Phase 1 pass, since there is
    // no real Keycloak instance to delegate to. This method exists to keep
    // the call site shaped correctly for a future swap-in.
    throw new Error(
      'KeycloakService.verifyCredentials is a Phase 1 stub — credential checks are simulated in auth.service.ts.',
    );
  }

  async issueSession(authIdentityId: string): Promise<{ accessToken: string; expiresInSeconds: number }> {
    // SIMULATED session token — not a real signed JWT, never a real OIDC
    // access token. Good enough for sandbox demo purposes only.
    return {
      accessToken: `sim-token-${authIdentityId}-${Date.now()}`,
      expiresInSeconds: 3600,
    };
  }

  async requestPasswordReset(_identifier: string): Promise<{ token: string }> {
    // SIMULATED reset token; a real implementation would trigger
    // Keycloak's email/SMS reset flow.
    return { token: `sim-reset-${crypto.randomUUID()}` };
  }

  async resetPassword(_token: string, _newPassword: string): Promise<boolean> {
    // SIMULATED — see auth.service.ts for where this is actually applied
    // against Customer.passwordHash in Phase 1.
    return true;
  }
}
