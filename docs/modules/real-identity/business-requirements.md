# Module 07: Real identity. Business requirements

Owner request, 2026-11-27: "integrate keycloak and mobile otp verification via
twilio verify … only free tries for demo purposes … login and registration and
email verification … should be via this not simulated". Owner choices on the
same day:
- keep our own screens
- real SMTP on a free tier
- also move admin sign-in and password reset to Keycloak
- branch from Module 06

## 1. Scope
| # | Requirement |
|---|---|
| R1 | Registration creates a real Keycloak user. Our database never stores the password. |
| R2 | Customer login checks the password against Keycloak and starts a real, expiring, signed session. Login still accepts email, mobile, customer number or id (canvas). |
| R3 | Email verification sends a real email (Keycloak) with a link. After clicking it, the customer returns to the app and the email counts as verified. |
| R4 | Onboarding mobile verification sends a real SMS OTP through Twilio Verify. No OTP is shown on screen. |
| R5 | Forgot password sends Keycloak's real reset email. The new password is set on Keycloak's page, and the customer then logs in at `/login`. |
| R6 | Admins sign in with a username and password (Keycloak). Roles and permissions stay as they are (ADR-0026/0035). IAM admins set an initial password when creating an admin. Suspending an admin disables their sign-in. |
| R7 | Logout ends the Keycloak session. |
| R8 | Existing demo customers can still log in with their old password. They move to Keycloak on first login. |
| R9 | Free credit only. Twilio sends are capped per day, and nothing in the automated tests calls Twilio or sends email. |
| R10 | Every behaviour has a `sandbox` mode, today's simulated flow, for automated tests. The demo runs in real mode. |

## 2. Out of scope
- Payment, card and product-action OTPs (they stay simulated).
- MFA at login (ADR-0004).
- Keycloak-hosted or themed login pages.
- Changing email or mobile after registration.
- Production hardening (TLS, CSRF tokens, refresh rotation): see the
  pre-production checklist.

## 3. Acceptance
- **Real mode, run by hand with the owner's Twilio-verified phone and real inbox:**
  register → real SMS OTP → real verification email → KYC → admin (Keycloak
  sign-in) approves → the customer logs out and back in → transfer.
- **Sandbox mode:** the full existing jest and Playwright suites pass unchanged.
- **Tests for the real-mode boundary:** a keycloak-mode integration spec
  covers register, login, session, refresh, logout, admin login and the Twilio
  fake. It runs against the Keycloak container and is skipped when Keycloak
  is down.

## Resolved decisions
| Question | Decision |
|---|---|
| Hosted Keycloak pages or our screens? | Our screens, backend-mediated ([ADR-0039](../../architecture/adr/0039-keycloak-integration-shape.md)) |
| Mail delivery | Free-tier real SMTP ([ADR-0038](../../architecture/adr/0038-real-identity-and-contact-verification.md)) |
| Sessions | Keycloak tokens in httpOnly cookies ([ADR-0040](../../architecture/adr/0040-oidc-sessions-in-cookies.md)) |
| OTP provider details and trial guard | [ADR-0041](../../architecture/adr/0041-twilio-verify-mobile-otp.md) |
