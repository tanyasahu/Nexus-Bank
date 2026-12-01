import { HttpException } from '@nestjs/common';
import * as crypto from 'crypto';
import { KeycloakError } from './keycloak.client';
import { isLegacyCustomer, looksLikeKeycloakId, migrateLegacyIdentity } from './legacy-migration';

/** Module 07 TD §4.3: who is legacy, and how a legacy customer moves to Keycloak on login. */
const sha = (p: string) => crypto.createHash('sha256').update(p).digest('hex');
const SUB = '3f6c1a2e-8b4d-4e1f-9a7c-0d2b5e6f7a81';

const legacy = {
  id: 'cust-1',
  email: 'asha@example.test',
  mobile: '9876543210',
  firstName: 'Asha',
  lastName: 'Rao',
  emailVerified: true,
  authIdentityId: 'sim-auth-1234',
  passwordHash: sha('Old!Passw0rd'),
};

describe('legacy customer detection', () => {
  it('recognises Keycloak ids as UUIDs only', () => {
    expect(looksLikeKeycloakId(SUB)).toBe(true);
    for (const id of ['sim-auth-3f6c1a2e-8b4d-4e1f-9a7c-0d2b5e6f7a81', 'draft-x', 'it-abc123', '']) expect(looksLikeKeycloakId(id)).toBe(false);
  });

  it('is legacy only with a password hash and a non-Keycloak id', () => {
    expect(isLegacyCustomer(legacy)).toBe(true);
    expect(isLegacyCustomer({ ...legacy, passwordHash: null })).toBe(false);
    expect(isLegacyCustomer({ ...legacy, authIdentityId: SUB })).toBe(false);
    expect(isLegacyCustomer({ ...legacy, authIdentityId: 'draft-1' })).toBe(true);
  });
});

describe('migrateLegacyIdentity', () => {
  const client = () => ({
    createUser: jest.fn().mockResolvedValue(SUB),
    findUserByEmail: jest.fn(),
    setPassword: jest.fn().mockResolvedValue(undefined),
  });

  it('refuses a wrong password with 401 and never calls Keycloak', async () => {
    const kc = client();
    const err = await migrateLegacyIdentity(kc as any, legacy, 'Wrong!Passw0rd').catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(401);
    expect(err.getResponse().message).toBe('Invalid credentials.');
    expect(kc.createUser).not.toHaveBeenCalled();
  });

  it('creates the Keycloak user with the old password and the current emailVerified', async () => {
    const kc = client();
    await expect(migrateLegacyIdentity(kc as any, legacy, 'Old!Passw0rd')).resolves.toBe(SUB);
    expect(kc.createUser).toHaveBeenCalledWith({
      username: legacy.email,
      email: legacy.email,
      firstName: 'Asha',
      lastName: 'Rao',
      enabled: true,
      emailVerified: true,
      attributes: { mobile: ['9876543210'] },
      credentials: [{ type: 'password', value: 'Old!Passw0rd', temporary: false }],
    });
  });

  it('on 409 finds the existing user by email and sets the password', async () => {
    const kc = client();
    kc.createUser.mockRejectedValue(new KeycloakError(409, undefined, 'User exists with same email'));
    kc.findUserByEmail.mockResolvedValue({ id: SUB, email: legacy.email });
    await expect(migrateLegacyIdentity(kc as any, legacy, 'Old!Passw0rd')).resolves.toBe(SUB);
    expect(kc.findUserByEmail).toHaveBeenCalledWith(legacy.email);
    expect(kc.setPassword).toHaveBeenCalledWith(SUB, 'Old!Passw0rd');
  });

  it('turns any other Keycloak failure into 503', async () => {
    const kc = client();
    kc.createUser.mockRejectedValue(new KeycloakError(0, 'network_error', undefined));
    const err = await migrateLegacyIdentity(kc as any, legacy, 'Old!Passw0rd').catch((e) => e);
    expect(err.getStatus()).toBe(503);
  });
});
