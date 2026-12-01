# ADR-0038: Real Keycloak, Twilio Verify and SMTP for sign-in and contact verification

- Status: Accepted
- Date: 2026-11-27
- Module: 07 Real identity (cuts across 01 Customer identity and 06 Admin console)

## Context
Until now everything identity-related was simulated: `KeycloakService` was a stub,
passwords were SHA-256 hashes in `customers.passwordHash`, mobile OTPs and email
tokens were returned to the UI (`devOtp`, `devToken`), and admins signed in by
name only. The owner asked (2026-11-27) that customer registration, login,
email verification, password reset, onboarding mobile OTP and admin sign-in
go through real Keycloak and Twilio Verify, using only free tiers and free trials.

CLAUDE.md said that nothing may call a real "KYC/identity-verification" API.
SOW §7, the actual exclusions list, does not exclude this. It excludes real
funds, payment rails, credit bureaus, cards, insurance, investments and
licensing. SOW §8 names Keycloak/OIDC as the auth stack.

## Decision
1. **What becomes real:**
   - Keycloak (self-hosted in Docker): customer and admin accounts, passwords,
     sessions, password reset, and email verification.
   - Twilio Verify (trial account): onboarding mobile OTP only.
   - A real SMTP server on a free tier (Gmail app password or Brevo): the
     email Keycloak sends.
2. **What stays simulated:** money, payment rails, KYC document checks
   (ADR-0007), card, loan and deposit decisions, and **payment, card and
   product-action OTPs** (`otp_challenges`). Those OTPs would spend trial
   credit on every transfer.
3. **Each integration has a switch, and `sandbox` is the default:**
   - `IDENTITY_PROVIDER=sandbox|keycloak` covers Keycloak, email verification,
     password reset and admin sign-in.
   - `SMS_OTP_PROVIDER=sandbox|twilio` covers mobile OTP.

   The sandbox path is today's behaviour, unchanged. The automated test suites
   force it on, because tests can't read a real inbox or phone and must not
   spend trial credit. The demo runs with `keycloak` and `twilio`.
4. **Protecting the free trial:**
   - The backend caps Twilio sends per day (`TWILIO_DAILY_SEND_CAP`, default 10).
   - It keeps the 30-second resend cooldown.
   - A real send never happens from a test.
5. **CLAUDE.md is updated:** the "Simulated is absolute" rule now names exactly
   what this ADR allows.

## Why
The owner wants a demo where sign-up and sign-in behave like a real bank's:
a real SMS arrives, a real email arrives, and the password lives in a real
identity provider. All three fit the SOW. Keeping the sandbox path means about
700 existing tests keep working without paid services.

## Advantages
- This is the Keycloak/OIDC stack the SOW names, built on the seam that ADR-0001
  prepared (`IIdentityProviderService`).
- Real, signed, expiring sessions replace the unsigned customer-id cookie when
  the switch is on (ADR-0040).
- No cost: Keycloak is self-hosted, Twilio uses trial credit, and SMTP uses a
  free tier.

## Disadvantages
- **There are now two modes.** The full-stack Playwright specs and the
  integration suite only cover `sandbox`. `keycloak`/`twilio` get their own
  integration spec, which uses a fake Twilio and the real Keycloak container,
  plus a manual smoke test. A bug that exists only in the real path can slip
  through the main suite.
- **Twilio trial limits** (as far as we know; check them in the Twilio console):
  - A trial account can only text numbers added as Verified Caller IDs.
  - Every verification spends trial credit.
  - Twilio rate-limits repeated sends to the same number.

  So the demo works only for the owner's pre-verified phones.
- **New external dependencies at demo time:** Keycloak must be running, and
  Twilio and the SMTP server must be reachable. Without them, sign-in fails in
  `keycloak` mode.
- **Real personal data reaches third parties:** sample customers' phone numbers
  go to Twilio and their email addresses go to the SMTP provider. Use only your
  own test numbers and addresses.

## Related
- [ADR-0001](0001-separate-auth-identity-from-customer.md): the identity seam.
- [ADR-0009](0009-secrets-management.md): Twilio, SMTP and Keycloak secrets
  live only in `.env`.
- [ADR-0039](0039-keycloak-integration-shape.md),
  [ADR-0040](0040-oidc-sessions-in-cookies.md),
  [ADR-0041](0041-twilio-verify-mobile-otp.md)
- [Pre-production security checklist](../pre-production-security-checklist.md)
