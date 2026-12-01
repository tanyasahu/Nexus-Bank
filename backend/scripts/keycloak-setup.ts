/**
 * Idempotent Keycloak provisioning for Module 07 (TD §7, ADR-0039 §2).
 *
 *   docker compose up -d keycloak
 *   cd backend && npm run keycloak:setup
 *
 * Reads backend/.env (dotenv) and the admin_users table (Prisma). Safe to run
 * again: everything is created-or-updated. It NEVER prints a password, the
 * client secret, or a token.
 *
 * Steps: master token → realm nexus-bank → client nexus-bank-backend (+ its
 * service-account roles) → realm role nexus-admin → one Keycloak user per
 * admin_users row, whose `sub` is written to admin_users.authIdentityId.
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { keycloakUsernameFor } from '../src/modules/admin-console/users/admin-users.rules';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const env = (k: string, fallback = '') => (process.env[k] ?? '').trim() || fallback;

const KC_URL = env('KEYCLOAK_URL', 'http://localhost:8080').replace(/\/+$/, '');
const REALM = env('KEYCLOAK_REALM', 'nexus-bank');
const CLIENT_ID = env('KEYCLOAK_CLIENT_ID', 'nexus-bank-backend');
const ADMIN_ROLE = env('ADMIN_ROLE_CLAIM', 'nexus-admin');
const FRONTEND_URL = env('FRONTEND_URL', 'http://localhost:3000').replace(/\/+$/, '');
const SERVICE_ACCOUNT_ROLES = ['manage-users', 'view-users', 'query-users'];

class SetupError extends Error {}

function required(k: string) {
  const v = env(k);
  if (!v) throw new SetupError(`${k} is not set in backend/.env`);
  return v;
}

let token = '';

async function api(method: string, p: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${KC_URL}/admin/realms${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 404 && method === 'GET') return res;
  if (!res.ok) {
    // Keycloak's error text never echoes credentials back; still, print only status and its short message.
    let msg = '';
    try {
      const j = (await res.json()) as { errorMessage?: string; error?: string };
      msg = j.errorMessage ?? j.error ?? '';
    } catch {
      /* not JSON */
    }
    throw new SetupError(`${method} ${p} failed: HTTP ${res.status}${msg ? ` (${msg})` : ''}`);
  }
  return res;
}

const json = async <T>(res: Response) => (await res.json()) as T;
const idFromLocation = (res: Response) => res.headers.get('location')?.split('/').pop() ?? '';

// 1. --------------------------------------------------------------- master token
async function masterToken() {
  const res = await fetch(`${KC_URL}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: 'admin-cli',
      grant_type: 'password',
      username: env('KEYCLOAK_ADMIN_USER', 'admin'),
      password: required('KEYCLOAK_ADMIN_PASSWORD'),
    }).toString(),
  }).catch(() => {
    throw new SetupError(`Keycloak is not reachable at ${KC_URL}. Start it with: docker compose up -d keycloak`);
  });
  if (!res.ok) throw new SetupError(`Master-realm sign-in failed (HTTP ${res.status}). Check KEYCLOAK_ADMIN_USER / KEYCLOAK_ADMIN_PASSWORD.`);
  token = (await json<{ access_token: string }>(res)).access_token;
}

// 2. --------------------------------------------------------------- realm
async function realm(summary: string[]) {
  const settings: Record<string, unknown> = {
    realm: REALM,
    enabled: true,
    loginWithEmailAllowed: true,
    duplicateEmailsAllowed: false,
    resetPasswordAllowed: true,
    bruteForceProtected: true,
    registrationAllowed: false,
    // Must stay off: with it on, Keycloak refuses the password grant for an
    // unverified email ("Account is not fully set up"), but customers sign in
    // before verifying (ADR-0003). Verification is driven by execute-actions-email.
    verifyEmail: false,
  };
  if (env('SMTP_HOST')) {
    settings.smtpServer = {
      host: env('SMTP_HOST'),
      port: env('SMTP_PORT', '587'),
      from: required('SMTP_FROM'),
      fromDisplayName: 'NEXUS BANK (sandbox)',
      auth: env('SMTP_USER') ? 'true' : 'false',
      user: env('SMTP_USER'),
      password: env('SMTP_PASSWORD'),
      starttls: env('SMTP_STARTTLS', 'true') === 'true' ? 'true' : 'false',
      ssl: 'false',
    };
  } else {
    console.warn('  ! SMTP_HOST is empty: the realm gets no SMTP server, so verify/reset emails cannot be sent.');
  }

  const existing = await api('GET', `/${REALM}`);
  if (existing.status === 404) {
    await api('POST', '', settings);
    summary.push(`realm ${REALM}: created`);
  } else {
    await api('PUT', `/${REALM}`, settings);
    summary.push(`realm ${REALM}: updated`);
  }

  // Keycloak 24+ drops attributes not declared in the user profile; let admins
  // (our service account) keep the customer's `mobile` attribute.
  const profile = await json<Record<string, unknown>>(await api('GET', `/${REALM}/users/profile`));
  if (profile.unmanagedAttributePolicy !== 'ADMIN_EDIT') {
    await api('PUT', `/${REALM}/users/profile`, { ...profile, unmanagedAttributePolicy: 'ADMIN_EDIT' });
  }
}

// 3. --------------------------------------------------------------- client
async function client(summary: string[]) {
  const rep = {
    clientId: CLIENT_ID,
    name: 'NEXUS BANK backend',
    enabled: true,
    protocol: 'openid-connect',
    publicClient: false,
    clientAuthenticatorType: 'client-secret',
    secret: required('KEYCLOAK_CLIENT_SECRET'),
    directAccessGrantsEnabled: true,
    serviceAccountsEnabled: true,
    standardFlowEnabled: true, // needed for the action-email redirect back to the frontend
    implicitFlowEnabled: false,
    redirectUris: [`${FRONTEND_URL}/*`],
    webOrigins: [FRONTEND_URL],
    attributes: { 'post.logout.redirect.uris': `${FRONTEND_URL}/*` },
  };
  const found = await json<Array<{ id: string }>>(await api('GET', `/${REALM}/clients?clientId=${encodeURIComponent(CLIENT_ID)}`));
  let id: string;
  if (found.length) {
    id = found[0].id;
    await api('PUT', `/${REALM}/clients/${id}`, rep);
    summary.push(`client ${CLIENT_ID}: updated`);
  } else {
    id = idFromLocation(await api('POST', `/${REALM}/clients`, rep));
    summary.push(`client ${CLIENT_ID}: created`);
  }

  const sa = await json<{ id: string }>(await api('GET', `/${REALM}/clients/${id}/service-account-user`));
  const rm = await json<Array<{ id: string }>>(await api('GET', `/${REALM}/clients?clientId=realm-management`));
  if (!rm.length) throw new SetupError('realm-management client not found in the realm.');
  const roles = [];
  for (const name of SERVICE_ACCOUNT_ROLES) roles.push(await json(await api('GET', `/${REALM}/clients/${rm[0].id}/roles/${name}`)));
  await api('POST', `/${REALM}/users/${sa.id}/role-mappings/clients/${rm[0].id}`, roles);
  summary.push(`service account roles: ${SERVICE_ACCOUNT_ROLES.join(', ')}`);
}

// 4. --------------------------------------------------------------- realm role
async function adminRole(summary: string[]) {
  const existing = await api('GET', `/${REALM}/roles/${encodeURIComponent(ADMIN_ROLE)}`);
  if (existing.status === 404) {
    await api('POST', `/${REALM}/roles`, { name: ADMIN_ROLE, description: 'NEXUS BANK admin console user (ADR-0039)' });
    summary.push(`realm role ${ADMIN_ROLE}: created`);
  } else {
    summary.push(`realm role ${ADMIN_ROLE}: exists`);
  }
  return json<unknown>(await api('GET', `/${REALM}/roles/${encodeURIComponent(ADMIN_ROLE)}`));
}

// 5. --------------------------------------------------------------- admin users
async function admins(prisma: PrismaClient, role: unknown, summary: string[]) {
  const password = required('KEYCLOAK_DEMO_ADMIN_PASSWORD');
  const rows = await prisma.adminUser.findMany({ orderBy: { createdAt: 'asc' } });
  for (const a of rows) {
    const username = keycloakUsernameFor(a.name);
    const [first, ...rest] = a.name.split(' ');
    const found = await json<Array<{ id: string }>>(await api('GET', `/${REALM}/users?exact=true&username=${encodeURIComponent(username)}`));
    let sub: string;
    let action: string;
    if (found.length) {
      sub = found[0].id;
      // Existing users keep their password (it may have been set by an IAM admin).
      await api('PUT', `/${REALM}/users/${sub}`, { enabled: a.status === 'ACTIVE', emailVerified: true });
      action = 'found';
    } else {
      sub = idFromLocation(
        await api('POST', `/${REALM}/users`, {
          username,
          email: `${username}@admins.nexus.local`,
          firstName: first,
          lastName: rest.join(' ') || first,
          enabled: a.status === 'ACTIVE',
          emailVerified: true,
          credentials: [{ type: 'password', value: password, temporary: false }],
        }),
      );
      action = 'created';
    }
    await api('POST', `/${REALM}/users/${sub}/role-mappings/realm`, [role]);
    if (a.authIdentityId !== sub) await prisma.adminUser.update({ where: { id: a.id }, data: { authIdentityId: sub } });
    summary.push(`admin ${a.name.padEnd(22)} username ${username.padEnd(22)} ${a.status.padEnd(9)} ${action}`);
  }
}

async function main() {
  const summary: string[] = [];
  const prisma = new PrismaClient();
  try {
    console.log(`Provisioning Keycloak at ${KC_URL} (realm ${REALM})...`);
    await masterToken();
    await realm(summary);
    await client(summary);
    const role = await adminRole(summary);
    await admins(prisma, role, summary);
    console.log('\nDone:');
    for (const line of summary) console.log(`  ${line}`);
    console.log('\nAdmins sign in with the username above and KEYCLOAK_DEMO_ADMIN_PASSWORD (newly created users only).');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(`keycloak:setup failed: ${e instanceof SetupError ? e.message : e instanceof Error ? e.message : 'unexpected error'}`);
  process.exit(1);
});
