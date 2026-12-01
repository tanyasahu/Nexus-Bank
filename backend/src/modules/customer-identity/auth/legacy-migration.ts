import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { identityUnavailable } from './identity-errors';
import { KeycloakClient, KeycloakError } from './keycloak.client';

/**
 * Legacy (sandbox-era) customers move to Keycloak on their first keycloak-mode
 * login (Module 07 TD §4.3, ADR-0039 §3).
 */
const KEYCLOAK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keycloak user ids are UUIDs; sandbox ids are `sim-auth-…`, `draft-…`, `it-…`. */
export const looksLikeKeycloakId = (id: string | null | undefined) => typeof id === 'string' && KEYCLOAK_ID.test(id);

export interface LegacyCandidate {
  email: string;
  mobile: string;
  firstName: string;
  lastName: string;
  emailVerified: boolean;
  authIdentityId: string;
  passwordHash: string | null;
}

export const isLegacyCustomer = (c: Pick<LegacyCandidate, 'passwordHash' | 'authIdentityId'>) => c.passwordHash != null && !looksLikeKeycloakId(c.authIdentityId);

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

const invalidCredentials = () => new UnauthorizedException('Invalid credentials.');

/**
 * Checks the old SHA-256 hash, then creates (or, on 409, re-passwords) the
 * Keycloak user. Returns the Keycloak `sub`; the caller stores it, nulls the
 * hash and writes the audit entry. The password is never logged.
 */
export async function migrateLegacyIdentity(
  kc: Pick<KeycloakClient, 'createUser' | 'findUserByEmail' | 'setPassword'>,
  c: LegacyCandidate,
  password: string,
): Promise<string> {
  if (c.passwordHash == null || sha256(password) !== c.passwordHash) throw invalidCredentials();
  try {
    return await kc.createUser({
      username: c.email,
      email: c.email,
      firstName: c.firstName,
      lastName: c.lastName,
      enabled: true,
      emailVerified: c.emailVerified,
      attributes: { mobile: [c.mobile] },
      credentials: [{ type: 'password', value: password, temporary: false }],
    });
  } catch (e) {
    if (e instanceof KeycloakError && e.status === 400) throw new BadRequestException(e.description ?? 'This password does not meet the password policy.');
    if (!(e instanceof KeycloakError) || e.status !== 409) throw identityUnavailable();
  }
  try {
    const existing = await kc.findUserByEmail(c.email);
    if (!existing) throw identityUnavailable();
    await kc.setPassword(existing.id, password);
    return existing.id;
  } catch (e) {
    if (e instanceof KeycloakError) throw identityUnavailable();
    throw e;
  }
}
