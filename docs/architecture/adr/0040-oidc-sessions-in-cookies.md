# ADR-0040: Keycloak tokens in httpOnly cookies, verified on every request

- Status: Accepted
- Date: 2026-11-27
- Module: 07 Real identity

## Context
Today `nexus_session` holds the raw customer id, unsigned. `ActivatedGuard`
also accepts an `x-customer-id` header, and admin identity comes from an
`x-admin-id` header. With real Keycloak (ADR-0038/0039) we need real sessions.

## Decision
1. **Customer cookies** (keycloak mode):
   - `nexus_session` = Keycloak access token (JWT).
   - `nexus_refresh` = refresh token.
   - Both `httpOnly`, `SameSite=Lax`. `secure` stays off over local HTTP (as today).
2. **`SessionMiddleware` verifies every request** (keycloak mode):
   - The JWT is checked against the realm JWKS using `jose`, with issuer =
     realm URL and `azp` = `nexus-bank-backend`.
   - `sub` is mapped to `Customer.authIdentityId` and placed on
     `req.customerId`, so nothing downstream changes.
   - **Expired access token:** the middleware uses the refresh token once,
     rewrites both cookies and continues.
   - **Invalid token or failed refresh:** the cookies are cleared and the
     request continues unauthenticated. Guards then answer 401/403 as today.
     The middleware itself never rejects.
3. **Admin cookies:** a separate pair, `nexus_admin_session` / `nexus_admin_refresh`,
   verified the same way. The token must also carry the `nexus-admin` realm
   role. `sub` is mapped to `admin_users.authIdentityId` and placed on
   `req.adminAuthId`. In keycloak mode `resolveAdmin` uses only this, and the
   `x-admin-id` header is ignored.
4. **Logout** calls Keycloak's end-session endpoint with the refresh token,
   which revokes it, then clears the cookies.
5. **The `x-customer-id` header fallback in `ActivatedGuard` is removed in both
   modes.** Nothing uses it (a grep across code and tests found no callers),
   and it lets any caller act as any customer.
6. **Sandbox mode is unchanged:** cookie = customer id, and `x-admin-id` is
   honoured. Integration and Playwright tests rely on this.

## Why
- Signed, expiring tokens are the real fix for the unsigned cookie (ADR-0009
  item 1, pre-production checklist).
- Keeping them in httpOnly cookies keeps them out of reach of page JavaScript,
  and the frontend's `credentials: "include"` calls keep working unchanged.

## Advantages
- No frontend token handling.
- `req.customerId` and `req.admin` keep their meaning, so no controller or
  service changes.
- A closed or suspended account loses access within one access-token lifetime
  (5 minutes by Keycloak's default). Admins are additionally checked against
  `admin_users.status` on every request.

## Disadvantages
- **Every authenticated request costs a database lookup** (sub → customer).
  That's acceptable at demo scale.
- **Refresh in middleware rewrites cookies on whichever request happens to hit
  expiry.** Two parallel requests can both refresh. Keycloak allows this
  unless refresh-token rotation with reuse detection is turned on, so we leave
  that off. (Pre-production: turn it on and serialise refresh.)
- **No CSRF token.** We rely on `SameSite=Lax` plus CORS limited to
  `FRONTEND_URL`, the same as today. This is already on the pre-production
  checklist.

## Related
- [ADR-0009](0009-secrets-management.md),
  [ADR-0026](0026-admin-rbac-foundation-in-module-03.md),
  [ADR-0039](0039-keycloak-integration-shape.md)
