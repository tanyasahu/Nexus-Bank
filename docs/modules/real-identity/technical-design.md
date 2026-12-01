# Module 07: Real identity. Technical design

Implements ADR-0038 to ADR-0041. **Sandbox mode must behave exactly as before.**
Every change below applies only when the relevant switch is on, except §6.1
(the `x-customer-id` removal).

## 1. Configuration (`backend/.env.example`, placeholders only, ADR-0009)
```
IDENTITY_PROVIDER=sandbox            # sandbox | keycloak
SMS_OTP_PROVIDER=sandbox             # sandbox | twilio
KEYCLOAK_URL=http://localhost:8080
KEYCLOAK_REALM=nexus-bank
KEYCLOAK_CLIENT_ID=nexus-bank-backend
KEYCLOAK_CLIENT_SECRET=changeme-not-a-real-secret
KEYCLOAK_ADMIN_USER=admin            # master-realm bootstrap admin (setup script only)
KEYCLOAK_ADMIN_PASSWORD=changeme
KEYCLOAK_DEMO_ADMIN_PASSWORD=changeme   # password given to seeded admin users by keycloak:setup
ADMIN_ROLE_CLAIM=nexus-admin
SMTP_HOST= SMTP_PORT=587 SMTP_USER= SMTP_PASSWORD= SMTP_FROM= SMTP_STARTTLS=true
TWILIO_ACCOUNT_SID= TWILIO_AUTH_TOKEN= TWILIO_VERIFY_SERVICE_SID=
TWILIO_VERIFY_BASE_URL=https://verify.twilio.com
TWILIO_DAILY_SEND_CAP=10
MOBILE_COUNTRY_CODE=+91
```
**Tests force `IDENTITY_PROVIDER=sandbox` and `SMS_OTP_PROVIDER=sandbox`.** They
do this through a jest `setupFiles` entry, before the app reads the
environment, whatever `.env` says. The only exception is the keycloak-mode
spec (§8), which sets its own values.

`docker-compose.yml` gains:
```
keycloak: quay.io/keycloak/keycloak:26.0, container nexus-bank-keycloak, command start-dev,
  env KC_BOOTSTRAP_ADMIN_USERNAME=${KEYCLOAK_ADMIN_USER:-admin}, KC_BOOTSTRAP_ADMIN_PASSWORD=${KEYCLOAK_ADMIN_PASSWORD:-admin},
  port 8080:8080, volume nexus_bank_keycloak_data:/opt/keycloak/data
```

## 2. Data model (one migration, `real_identity`)
- `AdminUser.authIdentityId String? @unique`: the Keycloak `sub`.
- `Customer.passwordHash` is already nullable. In keycloak mode it is null for
  new customers, and nulled after the legacy migration (§4.3).

## 3. Code layout (`backend/src/modules/customer-identity/`)
| File | Role |
|---|---|
| `auth/identity-config.ts` | `identityMode()`, `smsOtpMode()`, read from `process.env` on each call (so tests can switch) |
| `auth/keycloak.client.ts` | `KeycloakClient`: token endpoint (password and refresh grants, client credentials for the service account, with the service token cached until about 30 s before expiry), end-session, Admin API (`createUser`, `getUser`, `setEnabled`, `setPassword`, `executeActionsEmail`), plus `verifyAccessToken(jwt)` using `jose` `createRemoteJWKSet` (issuer `${KEYCLOAK_URL}/realms/${REALM}`, `azp` must equal the client id) |
| `auth/keycloak.service.ts` | `IIdentityProviderService`. The existing stub becomes `SandboxIdentityProvider` (unchanged behaviour), plus a `KeycloakIdentityProvider` that uses `KeycloakClient`. The provider is chosen by `identityMode()`. |
| `auth/session-cookies.ts` | Cookie names and options, and `setCustomerSession(res, tokens)` / `clearCustomerSession(res)`, plus the admin equivalents |
| `verification/sms-otp.provider.ts` | `SmsOtpProvider` interface, `SandboxSmsOtpProvider` (today's Map logic, unchanged messages, returns `devOtp`), `TwilioVerifyProvider` |
| `admin-rbac/admin-auth.controller.ts` | `POST /admin/auth/login`, `POST /admin/auth/logout`, and the public `GET /auth/config` (could also live in `auth.controller`) |
| `backend/scripts/keycloak-setup.ts` | Idempotent provisioning (§7). `package.json` gets `"keycloak:setup": "ts-node scripts/keycloak-setup.ts"`. |

Errors use the existing shape `{statusCode, error, code, message}`.

## 4. Customer flows in keycloak mode
### 4.1 Registration `POST /registration/submit`
The draft, uniqueness and takeover rules are unchanged. Then:
1. `createUser({username: email, email, firstName, lastName, enabled: true, emailVerified: false, attributes: {mobile: [mobile]}, credentials: [{type: 'password', value, temporary: false}]})`.
   - Keycloak's 409 → 400 "This email or mobile number is already in use." (ADR-0006 generic message).
   - Keycloak's 400 on password policy → 400 with Keycloak's message.
2. Save the Customer with `authIdentityId = sub` and `passwordHash = null`.
3. Get tokens with the password grant (`username = email`) and set the session
   cookies (§6).

The response body is unchanged.

### 4.2 Login `POST /auth/login`
1. Resolve the customer exactly as today.
2. If there's no customer → 401 "Invalid credentials."
3. If it's a legacy customer (§4.3), migrate first.
4. Password grant with `username = customer.email`.
   - `invalid_grant` → 401 "Invalid credentials."
   - Account disabled → 401 (same message).
5. CLOSED check after the password check, as today.
6. Write the audit entry `LOGIN_SUCCESS` and set cookies.

The response is unchanged, except `accessToken` is the real token's expiry
info: return `{customerId, activated, expiresInSeconds}` and **don't put
tokens in the body**.

### 4.3 Legacy migration on login
A customer is legacy when `passwordHash != null` and `authIdentityId` doesn't
look like a UUID (sandbox ids are `sim-auth-…`, `draft-…`, `it-…`).
1. If `sha256(password) !== passwordHash` → 401.
2. Otherwise `createUser` with the password and `emailVerified = customer.emailVerified`.
3. On 409 (a Keycloak user with that email already exists), look the user up
   by email and `setPassword`.
4. Update `authIdentityId = sub` and `passwordHash = null`.
5. Write the audit entry `IDENTITY_MIGRATED_TO_KEYCLOAK`.

### 4.4 Email verification
- `POST /verification/email/send`:
  - Enforce a 30 s cooldown (in-memory, per customer) → 400 "Please wait before requesting another email."
  - Call `executeActionsEmail(sub, ['VERIFY_EMAIL'], {client_id, redirect_uri: FRONTEND_URL + '/onboarding/verify-email?returned=1', lifespan: 86400})`.
  - Keycloak 5xx or SMTP failure → 503 `EMAIL_DELIVERY_UNAVAILABLE`.
  - Returns `{state: 'PENDING', delivery: 'EMAIL', expiresInSeconds: 86400}`, with **no `devToken`**.
- `POST /verification/email/confirm`:
  - `token` becomes **optional** in the DTO; sandbox mode still requires it
    (400 "Invalid verification token." when it's missing).
  - Keycloak mode ignores `token`, calls `getUser(sub)`, and continues only if
    `emailVerified` is true. Then the existing update + audit `EMAIL_VERIFIED`
    + `activation.recompute`.
  - Otherwise → 400 `EMAIL_NOT_YET_VERIFIED` "We haven't seen the link clicked yet. Open the email we sent, then try again."

### 4.5 Password reset
- `forgot-password`: the generic message as today. When a customer is found
  (and has a Keycloak identity; migrate is impossible without the password, so
  legacy customers get the same generic message), call
  `executeActionsEmail(sub, ['UPDATE_PASSWORD'], redirect_uri FRONTEND_URL + '/login')`.
  Write the audit entry `PASSWORD_RESET_REQUESTED`. **No `devToken`.**
- `reset-password` → 400 `RESET_VIA_EMAIL_LINK` "Use the link in the email we sent to set a new password."

### 4.6 Logout
Call end-session with the refresh cookie (ignore errors), clear both cookies,
and write the audit entry `LOGOUT` as today.

## 5. Mobile OTP in twilio mode (ADR-0041)
`VerificationService.sendMobileOtp` / `confirmMobileOtp` delegate to `SmsOtpProvider`.
- **Sandbox:** the exact current behaviour and messages.
- **Twilio:** E.164 = `MOBILE_COUNTRY_CODE + mobile`.
  - **Send:**
    1. Enforce the cooldown, 30 s per customer → 400 "Please wait before requesting another OTP.", as today.
    2. Check the daily cap → 429 `OTP_DAILY_CAP_REACHED` "Today's SMS allowance for this demo is used up. Try again tomorrow."
    3. `POST /v2/Services/{sid}/Verifications` with `To`, `Channel=sms`.

    Errors:
    - Twilio error code 21608 → 400 `MOBILE_NOT_ALLOWED_ON_TRIAL` "This demo can only text phone numbers verified in the Twilio trial account."
    - Code 60203 or HTTP 429 → 429 `OTP_RATE_LIMITED` "Too many codes sent to this number. Wait a few minutes."
    - Any other failure or network error → 503 `SMS_PROVIDER_UNAVAILABLE`.

    The count goes up only on a successful send. Returns
    `{state: 'PENDING', expiresInSeconds: 600}`, with **no `devOtp`**.
  - **Confirm:** `POST …/VerificationCheck` with `To`, `Code`.
    - `status=approved` → the existing update + audit `MOBILE_VERIFIED` + recompute.
    - `pending` → 400 "Incorrect OTP."
    - HTTP 404 → 400 "OTP expired. Request a new one."
    - Other → 503 `SMS_PROVIDER_UNAVAILABLE`.
  - Requests are `application/x-www-form-urlencoded` with Basic auth
    `ACCOUNT_SID:AUTH_TOKEN`. **Never log the auth token or the code.**

## 6. Sessions (ADR-0040)
### 6.1 Changes in all modes
`ActivatedGuard` reads only `req.customerId`. **The `x-customer-id` fallback is
deleted.**

### 6.2 Customer session in keycloak mode
`SessionMiddleware` becomes async:
1. Read `nexus_session` and call `verifyAccessToken`.
2. On success, look up the customer by `authIdentityId = sub` and set
   `req.customerId`.
3. On `ERR_JWT_EXPIRED` with `nexus_refresh` present: refresh grant →
   `setCustomerSession` → use the new access token.
4. Any other failure → `clearCustomerSession` and continue.

The middleware never throws.

Cookies:
- `nexus_session` and `nexus_refresh`: `httpOnly`, `sameSite: 'lax'`,
  `secure: false`, `path: '/'`, `maxAge` = the refresh token's
  `refresh_expires_in`.
- Admin: `nexus_admin_session` and `nexus_admin_refresh`, with the same options.

### 6.3 Admin session in keycloak mode
- The same middleware also verifies `nexus_admin_session`. The token must
  carry `realm_access.roles` containing `ADMIN_ROLE_CLAIM`. It sets
  `req.adminAuthId = sub`.
- `resolveAdmin`: when keycloak mode is on, it resolves only by
  `adminUser.authIdentityId = req.adminAuthId`, and the header is ignored. A
  missing, unknown or non-ACTIVE admin → `adminUnknown()`, as today. Update
  `adminForRequest` to pass the request.
- **`/admin/auth/login`, `/admin/auth/logout` and `/auth/config` must pass the
  global `PermissionGuard`.** Follow how the guard already treats unauthenticated
  routes, and add the narrowest exemption.

## 7. Admin flows in keycloak mode
- `POST /admin/auth/login {username, password}` (DTO: `@IsString` and
  `@IsNotEmpty` on both):
  1. Password grant.
  2. Verify the token has the role, and that `sub` matches an ACTIVE AdminUser.
     Failure → 401 `ADMIN_SIGNIN_FAILED` "Wrong username or password."; a
     suspended admin → 403 `ADMIN_UNKNOWN`.
  3. Set the admin cookies.
  4. Write the audit entry `ADMIN_LOGIN` (actorType ADMIN, via `adminAudit`).
  5. Return the same body as `GET /admin/me`.
- `POST /admin/auth/logout`: end-session, clear the cookies, write the audit
  entry `ADMIN_LOGOUT`.
- `POST /admin/users` (IAM): the DTO gains an optional `initialPassword`
  (`@MinLength(8)`), **required in keycloak mode** (400 when missing).
  - Create the Keycloak user: username = slug of the name (lowercase,
    non-alphanumerics → `.`), realm role `nexus-admin`.
  - Store the `sub`.
  - If Keycloak fails, don't create the AdminUser (create Keycloak first; if
    the database write fails, delete the Keycloak user, best effort).
- Suspend → `setEnabled(sub, false)`; reactivate → `setEnabled(sub, true)`.
  This is the Keycloak call, done before the database transaction. If it
  fails → 503 and nothing changes.
- `GET /auth/config` (public): `{identityProvider: 'sandbox' | 'keycloak', smsOtpProvider: 'sandbox' | 'twilio'}`.

**`keycloak:setup` script** (idempotent; it reads `backend/.env` through dotenv and uses Prisma):
1. Get a master token (`admin-cli`, password grant with `KEYCLOAK_ADMIN_USER` / `KEYCLOAK_ADMIN_PASSWORD`).
2. Create or update realm `nexus-bank`: `loginWithEmailAllowed`, `duplicateEmailsAllowed=false`,
   `resetPasswordAllowed`, `bruteForceProtected`, `registrationAllowed=false`,
   and `smtpServer` from the `SMTP_*` settings (skipped with a warning if
   `SMTP_HOST` is empty).
3. Create or update client `nexus-bank-backend`: confidential, `secret = KEYCLOAK_CLIENT_SECRET`,
   `directAccessGrantsEnabled`, `serviceAccountsEnabled`,
   `standardFlowEnabled=true` (needed for the action-email redirect), redirect
   URIs and web origins = `FRONTEND_URL/*`. Assign the service account
   `realm-management` roles `manage-users`, `view-users` and `query-users`.
4. Create the realm role `nexus-admin`.
5. For each `admin_users` row: create or find the Keycloak user (slug
   username, password `KEYCLOAK_DEMO_ADMIN_PASSWORD`, role `nexus-admin`,
   `emailVerified` true, email `<slug>@admins.nexus.local`), and write
   `authIdentityId`.
6. Print a summary. **Never print secrets.**

## 8. Tests
- **Unit:**
  - `TwilioVerifyProvider` with a mocked `fetch`: the send and check mappings,
    the cap, the cooldown, the error codes, and that no secrets are logged.
  - The middleware decision table (valid, expired+refresh, invalid) with a
    mocked `KeycloakClient`.
  - The legacy-migration rules.
  - The slug function.
- **Integration (sandbox):** all existing specs pass unchanged. Add assertions:
  - The `x-customer-id` header no longer grants access (403).
  - `email/confirm` without a token returns 400 in sandbox mode.
  - `GET /auth/config` returns sandbox.
- **Integration (keycloak mode),** `real-identity.int.spec.ts`:
  - It sets `IDENTITY_PROVIDER=keycloak` and `SMS_OTP_PROVIDER=twilio` before
    building the app.
  - `TWILIO_VERIFY_BASE_URL` points at an in-test `http` fake server.
  - It's skipped (with a clear log) when `${KEYCLOAK_URL}/realms/nexus-bank` is
    unreachable.
  - It covers:
    - register → cookies are a JWT
    - `GET /banking/...` is gated as before
    - login wrong password → 401, login right → cookies
    - a tampered cookie → treated as anonymous
    - logout revokes
    - the email-confirm flow (the test marks `emailVerified` through the Admin API to stand in for the click)
    - the mobile OTP flow through the Twilio fake (approved, pending, 404, 21608)
    - admin login and a permission-checked call through the cookie
    - `x-admin-id` ignored
- **Playwright:**
  - Mocked specs for the changed screens: verify-email with no `devToken`
    (the "I've verified" button and the `?returned=1` auto-confirm),
    verify-mobile with no `devOtp`, forgot-password with no `devToken`, and the
    admin login form in keycloak mode (mock `GET /auth/config`).
  - The existing sandbox specs stay as they are.

## 9. Frontend (`frontend/`)
- `GET /auth/config` is fetched where needed (no global state needed). If the
  call fails, assume sandbox.
- **Verify mobile:** if the response has no `devOtp`, show "We've sent a code
  to +91 ••••••<last 4>" and don't prefill or show any code. Show the API's
  `message` on errors, as today.
- **Verify email:** if the response has no `devToken`:
  - Show "We've emailed a verification link to <email>. Open it, then come back here."
  - Add an **"I've verified my email"** button → `confirm` with no token.
  - Add **"Resend email"**.
  - On load with `?returned=1`, call `confirm` automatically.
  - On 400 `EMAIL_NOT_YET_VERIFIED`, show the message.
  - The sandbox behaviour stays.
- **Forgot password:** if there's no `devToken`, show the generic message plus
  "Check your inbox for a reset link." and **don't** route to `/reset-password`.
- **Admin login:**
  - When `identityProvider === 'keycloak'`: a username and password form
    (labels "Username" and "Password", a "Sign in" button) → `POST /admin/auth/login`
    with `credentials: 'include'`. On success, store `nexus_admin_id` (the
    returned id) in localStorage as today, because display code uses it. The
    backend ignores the header in this mode.
  - Admin sign-out calls `POST /admin/auth/logout` before clearing localStorage.
  - In sandbox mode the name picker stays.
- **IAM "add admin" form:** add an "Initial password" field when in keycloak
  mode.
- Customer login, register and logout screens need no change (cookies are set
  by the backend).

## 10. Runbook (also in `docs/runbooks/real-identity.md`)
1. **Twilio:**
   - Sign up for a trial.
   - Add your phone under Verified Caller IDs.
   - Create a Verify Service.
   - Copy the account SID, the auth token and the service SID into `backend/.env`.
2. **SMTP:**
   - Gmail: turn on 2-step verification, create an App Password, then use
     `smtp.gmail.com`, port 587, STARTTLS.
   - Or Brevo: free tier, `smtp-relay.brevo.com`, port 587.
   - Put the values in `backend/.env`.
3. Run `docker compose up -d keycloak`, then `cd backend && npm run keycloak:setup`.
4. Set `IDENTITY_PROVIDER=keycloak` and `SMS_OTP_PROVIDER=twilio` in
   `backend/.env`, then restart the backend.
5. To run the automated suites, nothing changes: they force sandbox mode.
   **Full-stack Playwright needs the backend running in sandbox mode.**

## 11. Implementation deviations (recorded 2026-11-27)
- Suspending or reactivating an admin calls `setEnabled` inside the database
  transaction, after the rule checks. A refusal therefore never leaves Keycloak
  changed. If Keycloak fails, the response is 503 and the transaction rolls
  back.
- `@PublicAdminRoute()` exempts only `/admin/auth/login` and `/admin/auth/logout`
  from `PermissionGuard`.
- In sandbox mode, `/admin/auth/login` returns 404 and `/admin/auth/logout` is
  a no-op.
- New codes:
  - 503 `IDENTITY_PROVIDER_UNAVAILABLE`
  - 400 `INITIAL_PASSWORD_REQUIRED`
- Forgot-password always returns the generic message. If the email can't be
  delivered, the failure is logged rather than shown.
- If sign-in right after a successful registration fails, the customer is
  returned without cookies; they can sign in normally.
- Keycloak setup:
  - `verifyEmail=false` (otherwise the password grant fails before the email is verified)
  - `unmanagedAttributePolicy=ADMIN_EDIT` (keeps the `mobile` attribute)
  - web origin = `FRONTEND_URL`
- Start Keycloak with `docker compose --env-file backend/.env up -d keycloak`.
- Verify screens learn the email and mobile from sessionStorage, which
  registration writes. If they're missing, the screens use generic wording.
