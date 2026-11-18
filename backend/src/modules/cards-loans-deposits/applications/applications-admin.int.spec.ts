/**
 * GET /admin/applications gains `q` and `customerId`, a status comma list over
 * every status, and Page fields (Module 06 TD §5.9). Real AppModule, real DB.
 */
import { randomUUID } from 'crypto';
import { adminCall, call, key, useIntApp } from '../../../test-support/int-harness';
import { ActivationService } from '../../customer-identity/activation/activation.service';
import { sandboxScore } from './recommendation';

jest.setTimeout(90_000);
const ctx = useIntApp();
const KARAN = 'adm-karan-malhotra';
const NEHA = 'adm-neha-kulkarni';

async function customerWithApplication() {
  let id = randomUUID();
  while (sandboxScore(id) < 700) id = randomUUID();
  const tag = id.replace(/-/g, '').slice(0, 12);
  const c = await ctx.prisma.customer.create({
    data: {
      id,
      authIdentityId: `it-${tag}`,
      email: `it-${tag}@test.nexus.local`,
      mobile: `5${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
      firstName: 'Appq',
      lastName: `Z${tag}`,
      emailVerified: true,
      mobileVerified: true,
      kycStatus: 'APPROVED',
    },
  });
  await ctx.prisma.kycSubmission.create({ data: { customerId: id, step: 'review', personalInfo: { dob: '1990-01-01' }, address: {}, documents: {}, status: 'APPROVED' } });
  await ctx.app.get(ActivationService).recompute(id);
  const account = await ctx.prisma.account.findFirstOrThrow({ where: { customerId: id, isPrimary: true } });
  const apply = await call(
    ctx,
    id,
    'POST',
    '/loans/applications',
    { productCode: 'PL', amountPaise: 60_000_000, tenureMonths: 36, purpose: 'Home renovation', employmentType: 'SALARIED', monthlyIncomePaise: 20_000_000, disbursalAccountId: account.id, consent: true },
    { 'idempotency-key': key() },
  );
  expect(apply.status).toBe(201);
  const fresh = await ctx.prisma.customer.findUniqueOrThrow({ where: { id } });
  return { c: fresh, app: apply.body as { id: string; reference: string }, tag };
}

const list = (q: string, admin: string | null = KARAN) => adminCall(ctx, admin, 'GET', `/admin/applications${q}`);

describe('GET /admin/applications q, customerId, status list, paging', () => {
  it('q matches the reference, the customer name and the customer number, case-insensitively', async () => {
    const { c, app, tag } = await customerWithApplication();
    for (const q of [app.reference, app.reference.toLowerCase(), `z${tag}`.toUpperCase(), `Appq%20Z${tag}`, c.customerNumber!]) {
      const r = await list(`?q=${q}`);
      expect({ q, status: r.status, ids: r.body.items?.map((i: { id: string }) => i.id) }).toEqual({ q, status: 200, ids: [app.id] });
    }
    expect((await list(`?q=zzzz-no-such-${tag}`)).body.total).toBe(0);
  });

  it('customerId narrows to one customer; a malformed id is 400', async () => {
    const { c, app } = await customerWithApplication();
    await customerWithApplication(); // somebody else's application stays out
    const r = await list(`?customerId=${c.id}`);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([app.id]);
    expect(r.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect((await list('?customerId=not-a-uuid')).status).toBe(400);
  });

  it('status accepts any comma list; the default is still SUBMITTED,UNDER_REVIEW', async () => {
    const { c, app } = await customerWithApplication();
    expect((await list(`?customerId=${c.id}`)).body.items).toHaveLength(1);
    expect((await list(`?customerId=${c.id}&status=APPROVED,DECLINED,DISBURSED`)).body.total).toBe(0);
    const declined = await adminCall(ctx, KARAN, 'POST', `/admin/applications/${app.id}/decline`, { note: 'Not now' }, { 'idempotency-key': key() });
    expect(declined.status).toBe(200);
    expect((await list(`?customerId=${c.id}`)).body.total).toBe(0);
    const r = await list(`?customerId=${c.id}&status=APPROVED,DECLINED,DISBURSED`);
    expect(r.body.items.map((i: { id: string; status: string }) => [i.id, i.status])).toEqual([[app.id, 'DECLINED']]);
  });

  it('pageSize and page apply and are echoed; values out of range are 400', async () => {
    const r = await list('?pageSize=1&page=1');
    expect(r.body).toMatchObject({ page: 1, pageSize: 1 });
    expect(r.body.items.length).toBeLessThanOrEqual(1);
    expect((await list('?pageSize=101')).status).toBe(400);
    expect((await list('?page=0')).status).toBe(400);
  });

  it('scoping by permission is unchanged: Compliance (neither approve permission) gets 403', async () => {
    const r = await list('?q=abc', NEHA);
    expect({ status: r.status, code: r.body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
  });
});
