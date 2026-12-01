# Runbook: real identity (Module 07)

Turns on real Keycloak sign-in, real verification/reset emails and a real
onboarding SMS OTP (ADR-0038 to ADR-0041, `docs/modules/real-identity/technical-design.md`).
Everything else (money, KYC checks, payment/card/product OTPs) stays simulated.
All secrets go in `backend/.env` only, never in a committed file (ADR-0009).

## 1. Twilio Verify (trial)
1. Sign up for a Twilio trial account.
2. Add your phone number under **Verified Caller IDs** (a trial account can
   only text verified numbers; others get `MOBILE_NOT_ALLOWED_ON_TRIAL`).
3. Create a **Verify Service**.
4. Copy into `backend/.env`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
   `TWILIO_VERIFY_SERVICE_SID`. Keep `TWILIO_DAILY_SEND_CAP` low (default 10).
   The customer's stored 10-digit mobile is texted as `MOBILE_COUNTRY_CODE` + mobile.

## 2. SMTP (Keycloak sends the emails)
- **Gmail:** turn on 2-step verification, create an App Password, then
  `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_STARTTLS=true`,
  `SMTP_USER`/`SMTP_FROM` = your address, `SMTP_PASSWORD` = the App Password.
- **Or Brevo** (free tier): `SMTP_HOST=smtp-relay.brevo.com`, port 587, with
  the SMTP login and key from the Brevo console.

## 3. Keycloak
1. In `backend/.env` set `KEYCLOAK_ADMIN_PASSWORD`, a long random
   `KEYCLOAK_CLIENT_SECRET`, and `KEYCLOAK_DEMO_ADMIN_PASSWORD`.
2. From the repo root: `docker compose --env-file backend/.env up -d keycloak`
   (the `--env-file` makes the container's bootstrap admin match
   `KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD`; it only applies on the
   first start of an empty volume). Wait until http://localhost:8080 answers.
3. `cd backend && npm run keycloak:setup`. It is idempotent: it creates or
   updates the `nexus-bank` realm (SMTP from `.env`), the `nexus-bank-backend`
   client, the `nexus-admin` role, and one Keycloak user per admin. It prints
   each admin's username (e.g. `priya.menon`); new users get
   `KEYCLOAK_DEMO_ADMIN_PASSWORD`. Re-run it after changing SMTP settings or
   the client secret.

## 4. Switch the backend over
Set `IDENTITY_PROVIDER=keycloak` and `SMS_OTP_PROVIDER=twilio` in
`backend/.env`, then restart the backend. Check: `GET /auth/config` returns
`{"identityProvider":"keycloak","smsOtpProvider":"twilio"}`.
Existing sandbox customers move to Keycloak on their first sign-in with their
old password (audit `IDENTITY_MIGRATED_TO_KEYCLOAK`).

## 5. Tests
- Nothing changes for the automated suites: jest forces sandbox mode
  (`src/test-support/jest-env.ts`), whatever `.env` says.
- **Full-stack Playwright needs the backend running in sandbox mode.**
- `real-identity.int.spec.ts` exercises keycloak/twilio mode against the
  running Keycloak (after `keycloak:setup`) with a fake Twilio; it skips itself
  when Keycloak is unreachable.

## Troubleshooting
- `503 EMAIL_DELIVERY_UNAVAILABLE`: SMTP not configured in the realm, or the
  provider refused it. Fix `SMTP_*`, re-run `keycloak:setup`.
- `503 SMS_PROVIDER_UNAVAILABLE`: Twilio values missing/wrong, or Twilio down.
- `429 OTP_DAILY_CAP_REACHED`: today's cap is used; it resets at local midnight
  or on backend restart.
- Losing the Keycloak volume loses customer accounts; `keycloak:setup`
  restores admins only.

## Without Docker: run Keycloak natively (Windows)
Keycloak 26 needs only Java 21.
1. Download `keycloak-26.0.7.zip` from the Keycloak GitHub releases.
2. Extract it to `C:\dev\tools\` (outside the repo).
3. Start it in PowerShell:
   ```
   cd C:\dev\tools\keycloak-26.0.7
   $env:KC_BOOTSTRAP_ADMIN_USERNAME="admin"; $env:KC_BOOTSTRAP_ADMIN_PASSWORD="<KEYCLOAK_ADMIN_PASSWORD from backend/.env>"
   bin\kc.bat start-dev --http-port 8080
   ```
   The bootstrap admin is created only on the first start, and data is kept in
   `C:\dev\tools\keycloak-26.0.7\data`.
4. Then run `npm run keycloak:setup` as usual.
