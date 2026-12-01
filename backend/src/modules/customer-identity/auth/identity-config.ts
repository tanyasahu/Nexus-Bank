/**
 * Integration switches (ADR-0038 §3, Module 07 TD §1). Read from `process.env`
 * on every call, never captured at module load, so a spec can switch mode
 * before it builds its app. Anything other than the real-mode value is sandbox.
 * Changing backend/.env needs a backend restart: dotenv loads it once at boot.
 */
export type IdentityMode = 'sandbox' | 'keycloak';
export type SmsOtpMode = 'sandbox' | 'twilio';

export const identityMode = (): IdentityMode => (process.env.IDENTITY_PROVIDER?.trim().toLowerCase() === 'keycloak' ? 'keycloak' : 'sandbox');

export const smsOtpMode = (): SmsOtpMode => (process.env.SMS_OTP_PROVIDER?.trim().toLowerCase() === 'twilio' ? 'twilio' : 'sandbox');

export const isKeycloakMode = () => identityMode() === 'keycloak';

/** Keycloak settings with the TD §1 defaults. The secret is never logged. */
export function keycloakSettings() {
  const url = (process.env.KEYCLOAK_URL || 'http://localhost:8080').replace(/\/+$/, '');
  const realm = process.env.KEYCLOAK_REALM || 'nexus-bank';
  return {
    url,
    realm,
    issuer: `${url}/realms/${realm}`,
    clientId: process.env.KEYCLOAK_CLIENT_ID || 'nexus-bank-backend',
    clientSecret: process.env.KEYCLOAK_CLIENT_SECRET || '',
    adminRole: process.env.ADMIN_ROLE_CLAIM || 'nexus-admin',
  };
}

export const frontendUrl = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
