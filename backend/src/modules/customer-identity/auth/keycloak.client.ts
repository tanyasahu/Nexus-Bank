import { Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { keycloakSettings } from './identity-config';

/** Token endpoint response (password / refresh grants). */
export interface KeycloakTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  refresh_expires_in: number;
}

export interface KeycloakUserRep {
  id: string;
  username?: string;
  email?: string;
  emailVerified?: boolean;
  enabled?: boolean;
}

export interface NewKeycloakUser {
  username: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled: boolean;
  emailVerified: boolean;
  attributes?: Record<string, string[]>;
  credentials?: { type: 'password'; value: string; temporary: boolean }[];
}

export interface VerifiedToken extends JWTPayload {
  sub: string;
  azp?: string;
  realm_access?: { roles?: string[] };
}

/**
 * A failed Keycloak call. `status` is the HTTP status (0 for a network error),
 * `error` is the OAuth `error` field when there is one (`invalid_grant`, ...).
 * The message never contains a password, secret or token.
 */
export class KeycloakError extends Error {
  constructor(
    readonly status: number,
    readonly error: string | undefined,
    readonly description: string | undefined,
  ) {
    super(`Keycloak call failed (${status}${error ? ` ${error}` : ''})`);
  }
}

/**
 * Thin fetch-based Keycloak client (Module 07 TD §3, ADR-0039/0040): the OIDC
 * token and end-session endpoints, the Admin REST API through the client's
 * service account, and access-token verification against the realm JWKS.
 * No SDK. Settings are read per call (identity-config.ts).
 */
@Injectable()
export class KeycloakClient {
  private serviceToken: { token: string; until: number } | null = null;
  private jwks: { issuer: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

  private get s() {
    return keycloakSettings();
  }

  private oidc(path: string) {
    return `${this.s.issuer}/protocol/openid-connect/${path}`;
  }

  private adminUrl(path: string) {
    return `${this.s.url}/admin/realms/${this.s.realm}${path}`;
  }

  private async form(url: string, fields: Record<string, string>): Promise<Response> {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      });
    } catch {
      throw new KeycloakError(0, 'network_error', undefined);
    }
  }

  private static async fail(res: Response): Promise<never> {
    let body: { error?: string; error_description?: string; errorMessage?: string } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* not JSON */
    }
    throw new KeycloakError(res.status, body.error, body.error_description ?? body.errorMessage);
  }

  private async tokenGrant(fields: Record<string, string>): Promise<KeycloakTokens> {
    const res = await this.form(this.oidc('token'), { client_id: this.s.clientId, client_secret: this.s.clientSecret, ...fields });
    if (!res.ok) return KeycloakClient.fail(res);
    return (await res.json()) as KeycloakTokens;
  }

  passwordGrant(username: string, password: string) {
    return this.tokenGrant({ grant_type: 'password', username, password, scope: 'openid' });
  }

  refreshGrant(refreshToken: string) {
    return this.tokenGrant({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  /** Revokes the refresh token's session. */
  async endSession(refreshToken: string): Promise<void> {
    const res = await this.form(this.oidc('logout'), { client_id: this.s.clientId, client_secret: this.s.clientSecret, refresh_token: refreshToken });
    if (!res.ok) await KeycloakClient.fail(res);
  }

  /** Service-account token, cached until about 30 s before it expires. */
  private async adminToken(): Promise<string> {
    if (this.serviceToken && Date.now() < this.serviceToken.until) return this.serviceToken.token;
    const t = await this.tokenGrant({ grant_type: 'client_credentials' });
    this.serviceToken = { token: t.access_token, until: Date.now() + Math.max(0, t.expires_in - 30) * 1000 };
    return t.access_token;
  }

  private async admin(method: string, path: string, body?: unknown): Promise<Response> {
    const token = await this.adminToken();
    let res: Response;
    try {
      res = await fetch(this.adminUrl(path), {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new KeycloakError(0, 'network_error', undefined);
    }
    if (!res.ok) return KeycloakClient.fail(res);
    return res;
  }

  /** Creates a user and returns its id (`sub`), taken from the Location header. */
  async createUser(user: NewKeycloakUser): Promise<string> {
    const res = await this.admin('POST', '/users', user);
    const id = res.headers.get('location')?.split('/').pop();
    if (id) return id;
    const found = await this.findUserByUsername(user.username);
    if (!found) throw new KeycloakError(502, 'no_user_id', undefined);
    return found.id;
  }

  async getUser(id: string): Promise<KeycloakUserRep> {
    return (await (await this.admin('GET', `/users/${encodeURIComponent(id)}`)).json()) as KeycloakUserRep;
  }

  async findUserByEmail(email: string): Promise<KeycloakUserRep | null> {
    const list = (await (await this.admin('GET', `/users?exact=true&email=${encodeURIComponent(email)}`)).json()) as KeycloakUserRep[];
    return list[0] ?? null;
  }

  async findUserByUsername(username: string): Promise<KeycloakUserRep | null> {
    const list = (await (await this.admin('GET', `/users?exact=true&username=${encodeURIComponent(username)}`)).json()) as KeycloakUserRep[];
    return list[0] ?? null;
  }

  async deleteUser(id: string): Promise<void> {
    await this.admin('DELETE', `/users/${encodeURIComponent(id)}`);
  }

  /** Partial update of a user representation (Keycloak merges the given fields). */
  async updateUser(id: string, changes: Partial<Omit<KeycloakUserRep, 'id'>>): Promise<void> {
    await this.admin('PUT', `/users/${encodeURIComponent(id)}`, changes);
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.updateUser(id, { enabled });
  }

  async setPassword(id: string, password: string): Promise<void> {
    await this.admin('PUT', `/users/${encodeURIComponent(id)}/reset-password`, { type: 'password', value: password, temporary: false });
  }

  /** Assigns a realm role (by name) to a user. */
  async addRealmRole(id: string, roleName: string): Promise<void> {
    const role = await (await this.admin('GET', `/roles/${encodeURIComponent(roleName)}`)).json();
    await this.admin('POST', `/users/${encodeURIComponent(id)}/role-mappings/realm`, [role]);
  }

  /** Sends Keycloak's action email (VERIFY_EMAIL, UPDATE_PASSWORD). */
  async executeActionsEmail(id: string, actions: string[], opts: { redirectUri: string; lifespan?: number }): Promise<void> {
    const q = new URLSearchParams({ client_id: this.s.clientId, redirect_uri: opts.redirectUri });
    if (opts.lifespan) q.set('lifespan', String(opts.lifespan));
    await this.admin('PUT', `/users/${encodeURIComponent(id)}/execute-actions-email?${q.toString()}`, actions);
  }

  /**
   * Verifies a realm access token: signature (JWKS), expiry, issuer, and
   * `azp` = our client id. Throws jose's errors (`code` `ERR_JWT_EXPIRED`, ...).
   */
  async verifyAccessToken(jwt: string): Promise<VerifiedToken> {
    const { issuer, clientId } = this.s;
    if (!this.jwks || this.jwks.issuer !== issuer) {
      this.jwks = { issuer, set: createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`)) };
    }
    const { payload } = await jwtVerify(jwt, this.jwks.set, { issuer });
    if (payload.azp !== clientId || typeof payload.sub !== 'string') {
      const err = new Error('Token was not issued to this client.') as Error & { code: string };
      err.code = 'ERR_JWT_CLAIM_VALIDATION_FAILED';
      throw err;
    }
    return payload as VerifiedToken;
  }
}

/** Realm roles carried by a verified token. */
export const realmRoles = (t: VerifiedToken): string[] => t.realm_access?.roles ?? [];
