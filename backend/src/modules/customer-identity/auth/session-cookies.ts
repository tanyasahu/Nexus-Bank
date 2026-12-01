import { CookieOptions, Response } from 'express';

/**
 * Session cookie names and options (ADR-0040, Module 07 TD §6.2).
 * Sandbox: `nexus_session` = customer id (unchanged). Keycloak mode:
 * `nexus_session` = access token, `nexus_refresh` = refresh token, and the
 * admin pair `nexus_admin_session` / `nexus_admin_refresh`.
 */
export const SESSION_COOKIE = 'nexus_session';
export const REFRESH_COOKIE = 'nexus_refresh';
export const ADMIN_SESSION_COOKIE = 'nexus_admin_session';
export const ADMIN_REFRESH_COOKIE = 'nexus_admin_refresh';

/** Exactly the options the sandbox cookie has always used. */
export const SANDBOX_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  // Phase 1 runs over plain HTTP locally; secure cookies would never be sent.
  secure: false,
};

const tokenCookieOptions = (maxAgeSeconds: number): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: false,
  path: '/',
  ...(maxAgeSeconds > 0 ? { maxAge: maxAgeSeconds * 1000 } : {}),
});

const CLEAR_OPTIONS: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: false, path: '/' };

export interface SessionTokens {
  access_token: string;
  refresh_token: string;
  refresh_expires_in: number;
}

/** Sandbox session: the cookie value is the customer id (unchanged behaviour). */
export function setSandboxCustomerSession(res: Response, customerId: string) {
  res.cookie(SESSION_COOKIE, customerId, SANDBOX_COOKIE_OPTIONS);
}

export function setCustomerSession(res: Response, tokens: SessionTokens) {
  const opts = tokenCookieOptions(tokens.refresh_expires_in);
  res.cookie(SESSION_COOKIE, tokens.access_token, opts);
  res.cookie(REFRESH_COOKIE, tokens.refresh_token, opts);
}

export function clearCustomerSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, CLEAR_OPTIONS);
  res.clearCookie(REFRESH_COOKIE, CLEAR_OPTIONS);
}

export function setAdminSession(res: Response, tokens: SessionTokens) {
  const opts = tokenCookieOptions(tokens.refresh_expires_in);
  res.cookie(ADMIN_SESSION_COOKIE, tokens.access_token, opts);
  res.cookie(ADMIN_REFRESH_COOKIE, tokens.refresh_token, opts);
}

export function clearAdminSession(res: Response) {
  res.clearCookie(ADMIN_SESSION_COOKIE, CLEAR_OPTIONS);
  res.clearCookie(ADMIN_REFRESH_COOKIE, CLEAR_OPTIONS);
}
