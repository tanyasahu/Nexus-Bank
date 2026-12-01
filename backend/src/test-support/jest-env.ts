/**
 * Jest setupFiles entry (Module 07 TD §1): runs before any test module loads,
 * so a developer's real-mode backend/.env can never switch the suites to
 * Keycloak or Twilio. ConfigModule's dotenv load does not override variables
 * that are already set. Only real-identity.int.spec.ts overrides these, itself,
 * before it builds its app.
 */
process.env.IDENTITY_PROVIDER = 'sandbox';
process.env.SMS_OTP_PROVIDER = 'sandbox';
