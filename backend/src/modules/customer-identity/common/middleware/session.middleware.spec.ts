import { SessionMiddleware } from './session.middleware';

/**
 * Module 07 TD §6.2/§6.3 decision table (keycloak mode) with a mocked
 * KeycloakClient, plus the unchanged sandbox behaviour. The middleware never throws.
 */
const SUB = 'sub-customer';
const ADMIN_SUB = 'sub-admin';

const expired = () => Object.assign(new Error('"exp" claim timestamp check failed'), { code: 'ERR_JWT_EXPIRED' });
const invalid = () => Object.assign(new Error('signature verification failed'), { code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });

function setup(cookies: Record<string, string>) {
  const kc = {
    verifyAccessToken: jest.fn(),
    refreshGrant: jest.fn(),
  };
  const prisma = {
    customer: { findUnique: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
  };
  const req: any = { cookies };
  const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };
  const next = jest.fn();
  const mw = new SessionMiddleware(kc as any, prisma as any);
  return { kc, prisma, req, res, next, run: () => mw.use(req, res, next) };
}

const cookieNames = (fn: jest.Mock) => fn.mock.calls.map((c) => c[0]).sort();

describe('SessionMiddleware — sandbox mode', () => {
  beforeEach(() => {
    process.env.IDENTITY_PROVIDER = 'sandbox';
  });

  it('uses the cookie value as the customer id and never calls Keycloak', async () => {
    const t = setup({ nexus_session: 'cust-42' });
    await t.run();
    expect(t.req.customerId).toBe('cust-42');
    expect(t.kc.verifyAccessToken).not.toHaveBeenCalled();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('leaves the request anonymous without a cookie', async () => {
    const t = setup({});
    await t.run();
    expect(t.req.customerId).toBeUndefined();
    expect(t.next).toHaveBeenCalledTimes(1);
  });
});

describe('SessionMiddleware — keycloak mode', () => {
  beforeEach(() => {
    process.env.IDENTITY_PROVIDER = 'keycloak';
    process.env.ADMIN_ROLE_CLAIM = 'nexus-admin';
  });
  afterAll(() => {
    process.env.IDENTITY_PROVIDER = 'sandbox';
  });

  it('valid access token → customer resolved by authIdentityId', async () => {
    const t = setup({ nexus_session: 'good.jwt', nexus_refresh: 'r1' });
    t.kc.verifyAccessToken.mockResolvedValue({ sub: SUB });
    await t.run();
    expect(t.prisma.customer.findUnique).toHaveBeenCalledWith({ where: { authIdentityId: SUB }, select: { id: true } });
    expect(t.req.customerId).toBe('cust-1');
    expect(t.res.cookie).not.toHaveBeenCalled();
    expect(t.res.clearCookie).not.toHaveBeenCalled();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('valid token for an unknown sub → anonymous', async () => {
    const t = setup({ nexus_session: 'good.jwt' });
    t.kc.verifyAccessToken.mockResolvedValue({ sub: SUB });
    t.prisma.customer.findUnique.mockResolvedValue(null);
    await t.run();
    expect(t.req.customerId).toBeUndefined();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('expired access + refresh cookie → refresh grant, both cookies rewritten, request authenticated', async () => {
    const t = setup({ nexus_session: 'old.jwt', nexus_refresh: 'r1' });
    t.kc.verifyAccessToken.mockRejectedValueOnce(expired()).mockResolvedValueOnce({ sub: SUB });
    t.kc.refreshGrant.mockResolvedValue({ access_token: 'new.jwt', refresh_token: 'r2', expires_in: 300, refresh_expires_in: 1800 });
    await t.run();
    expect(t.kc.refreshGrant).toHaveBeenCalledWith('r1');
    expect(t.kc.verifyAccessToken).toHaveBeenLastCalledWith('new.jwt');
    expect(t.res.cookie).toHaveBeenCalledWith('nexus_session', 'new.jwt', expect.objectContaining({ httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 1_800_000 }));
    expect(t.res.cookie).toHaveBeenCalledWith('nexus_refresh', 'r2', expect.objectContaining({ httpOnly: true, maxAge: 1_800_000 }));
    expect(t.req.customerId).toBe('cust-1');
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('expired access and the refresh fails → cookies cleared, anonymous', async () => {
    const t = setup({ nexus_session: 'old.jwt', nexus_refresh: 'r1' });
    t.kc.verifyAccessToken.mockRejectedValue(expired());
    t.kc.refreshGrant.mockRejectedValue(new Error('invalid_grant'));
    await t.run();
    expect(cookieNames(t.res.clearCookie)).toEqual(['nexus_refresh', 'nexus_session']);
    expect(t.req.customerId).toBeUndefined();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('expired access without a refresh cookie → cleared, no refresh attempted', async () => {
    const t = setup({ nexus_session: 'old.jwt' });
    t.kc.verifyAccessToken.mockRejectedValue(expired());
    await t.run();
    expect(t.kc.refreshGrant).not.toHaveBeenCalled();
    expect(cookieNames(t.res.clearCookie)).toEqual(['nexus_refresh', 'nexus_session']);
    expect(t.req.customerId).toBeUndefined();
  });

  it('invalid (tampered) token → cookies cleared, no refresh, anonymous', async () => {
    const t = setup({ nexus_session: 'tampered.jwt', nexus_refresh: 'r1' });
    t.kc.verifyAccessToken.mockRejectedValue(invalid());
    await t.run();
    expect(t.kc.refreshGrant).not.toHaveBeenCalled();
    expect(cookieNames(t.res.clearCookie)).toEqual(['nexus_refresh', 'nexus_session']);
    expect(t.req.customerId).toBeUndefined();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('a sandbox-style cookie (a raw customer id) is not accepted', async () => {
    const t = setup({ nexus_session: 'cust-1' });
    t.kc.verifyAccessToken.mockRejectedValue(Object.assign(new Error('Invalid Compact JWS'), { code: 'ERR_JWS_INVALID' }));
    await t.run();
    expect(t.req.customerId).toBeUndefined();
  });

  it('never throws, even if the database lookup fails', async () => {
    const t = setup({ nexus_session: 'good.jwt' });
    t.kc.verifyAccessToken.mockResolvedValue({ sub: SUB });
    t.prisma.customer.findUnique.mockRejectedValue(new Error('db down'));
    await expect(t.run()).resolves.toBeUndefined();
    expect(t.req.customerId).toBeUndefined();
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it('admin token with the nexus-admin role → req.adminAuthId', async () => {
    const t = setup({ nexus_admin_session: 'admin.jwt' });
    t.kc.verifyAccessToken.mockResolvedValue({ sub: ADMIN_SUB, realm_access: { roles: ['nexus-admin'] } });
    await t.run();
    expect(t.req.adminAuthId).toBe(ADMIN_SUB);
    expect(t.req.customerId).toBeUndefined();
  });

  it('admin token without the role → admin cookies cleared, no adminAuthId', async () => {
    const t = setup({ nexus_admin_session: 'admin.jwt' });
    t.kc.verifyAccessToken.mockResolvedValue({ sub: ADMIN_SUB, realm_access: { roles: ['offline_access'] } });
    await t.run();
    expect(t.req.adminAuthId).toBeUndefined();
    expect(cookieNames(t.res.clearCookie)).toEqual(['nexus_admin_refresh', 'nexus_admin_session']);
  });

  it('expired admin token + refresh → admin cookies rewritten', async () => {
    const t = setup({ nexus_admin_session: 'old.jwt', nexus_admin_refresh: 'ar1' });
    t.kc.verifyAccessToken.mockRejectedValueOnce(expired()).mockResolvedValueOnce({ sub: ADMIN_SUB, realm_access: { roles: ['nexus-admin'] } });
    t.kc.refreshGrant.mockResolvedValue({ access_token: 'new.admin.jwt', refresh_token: 'ar2', expires_in: 300, refresh_expires_in: 1800 });
    await t.run();
    expect(cookieNames(t.res.cookie)).toEqual(['nexus_admin_refresh', 'nexus_admin_session']);
    expect(t.req.adminAuthId).toBe(ADMIN_SUB);
  });
});
