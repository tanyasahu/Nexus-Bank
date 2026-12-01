# ADR-0039: Keycloak behind our own screens (backend-mediated)

- Status: Accepted
- Date: 2026-11-27
- Module: 07 Real identity

## Context
ADR-0038 makes Keycloak real. The design canvas, which is the UI source of
truth, defines our own login, registration, forgot-password and admin sign-in
screens. The owner chose to keep them rather than redirect to Keycloak's
hosted pages.

## Decision
1. **Realm and clients:**
   - One realm, `nexus-bank`.
   - One confidential client, `nexus-bank-backend`, with the password grant on
     and a service account that has `realm-management` `manage-users` and
     `view-users`.
   - A realm role `nexus-admin` (`ADMIN_ROLE_CLAIM`) marks admin users.
2. **Setup script.** `npm run keycloak:setup` (`backend/scripts/keycloak-setup.ts`)
   provisions everything idempotently through the master-realm admin API:
   - the realm (login with email, no duplicate emails, brute-force protection,
     SMTP settings from `.env`)
   - the client, using `KEYCLOAK_CLIENT_SECRET` from `.env`
   - the role
   - a Keycloak user for each `admin_users` row, with username = slug of the
     name (`priya.menon`) and password = `KEYCLOAK_DEMO_ADMIN_PASSWORD`; each
     user's `sub` is written to the new `admin_users.authIdentityId` column

   Keycloak runs in Docker (`start-dev`, its own file database on a volume,
   port 8080).
3. **Customers:**
   - **Registration submit** creates the Keycloak user through the Admin API:
     username = email, `emailVerified=false`, a non-temporary password, and a
     `mobile` attribute. The returned id becomes `Customer.authIdentityId`, and
     `passwordHash` stays null.
   - **Login** resolves our identifiers (email, mobile, customer number or id)
     to the customer, then calls Keycloak's token endpoint with the password
     grant, using the customer's email as the username.
   - **Legacy customers migrate on first login.** A customer still holding a
     sandbox identity (`authIdentityId` not a Keycloak id, `passwordHash` set)
     signs in with their old password. If the SHA-256 hash matches, we create
     their Keycloak user with that password, store the new `sub`, and null the
     hash.
4. **Email verification** uses Keycloak's real email, in two calls:
   - `POST /verification/email/send` calls `execute-actions-email` with
     `VERIFY_EMAIL` and a `redirect_uri` back to
     `/onboarding/verify-email?returned=1`.
   - `POST /verification/email/confirm` reads the Keycloak user. If
     `emailVerified` is true, it marks the customer verified, writes the audit
     entry and recomputes activation. Otherwise it returns 400
     `EMAIL_NOT_YET_VERIFIED`.
5. **Password reset:** `forgot-password` calls `execute-actions-email` with
   `UPDATE_PASSWORD` and a redirect to `/login`. Keycloak's own page sets the
   new password. In this mode `POST /auth/reset-password` returns 400
   `RESET_VIA_EMAIL_LINK`.
6. **Admins:** `POST /admin/auth/login {username, password}` uses the password
   grant. The token must carry `nexus-admin` and its `sub` must match an ACTIVE
   `admin_users.authIdentityId`. Roles and permissions stay in our database
   (ADR-0012/0026); Keycloak only authenticates.
   - Creating an admin (`POST /admin/users`) creates the Keycloak user. The
     IAM admin supplies an `initialPassword`.
   - Suspending or reactivating an admin toggles `enabled` in Keycloak.

## Why
- Keeping our screens keeps the design canvas intact.
- Backend mediation keeps the client secret, and all token handling, off the
  browser.
- Migrating on login means existing demo customers keep working with no bulk
  script.

## Advantages
- The canvas screens and copy stay unchanged. Only the verify-email, forgot and
  admin-login screens change, to the minimum required.
- Keycloak handles password hashing, brute-force lockout, reset links and email
  verification. We no longer store passwords.
- The setup is reproducible from a single script.

## Disadvantages
- **The password grant (ROPC) is deprecated in OAuth 2.1** and bypasses
  Keycloak's login UI, which includes its MFA and WebAuthn flows. A real bank
  would move to Authorization Code + PKCE with a themed Keycloak login. This
  item is added to the pre-production checklist.
- **Two systems hold the email** (Keycloak and `customers`). Nothing in Phase 1
  changes an email, but a future email change must update both.
- **Keycloak's email pages are not themed.** The verify and reset pages are
  Keycloak's default pages, not the canvas design.
- **The file database inside the Keycloak container** is not production-grade.
  Recreating the volume loses users; `keycloak:setup` then restores admins but
  not customers.

## Related
- [ADR-0001](0001-separate-auth-identity-from-customer.md),
  [ADR-0006](0006-draft-autosave-and-uniqueness-and-resubmission.md),
  [ADR-0026](0026-admin-rbac-foundation-in-module-03.md),
  [ADR-0038](0038-real-identity-and-contact-verification.md),
  [ADR-0040](0040-oidc-sessions-in-cookies.md)
