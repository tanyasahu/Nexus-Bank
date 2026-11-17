/**
 * Module 03 foundation reference data (cards-loans-deposits technical-design
 * §4.1, §9.2 items 4 and 6, §13 "Migration"), checked after migrate + boot.
 */
import { call, newCustomer, useIntApp } from '../../../test-support/int-harness';

jest.setTimeout(60_000);
const ctx = useIntApp();

describe('Seeded system accounts (TD §4.1)', () => {
  it.each([
    ['LOAN_FUNDING', '000000000006'],
    ['LOAN_INTEREST_INCOME', '000000000007'],
    ['CARD_SETTLEMENT', '000000000008'],
  ])('%s exists as a SYSTEM account numbered %s', async (code, number) => {
    const a = await ctx.prisma.account.findUnique({ where: { systemCode: code } });
    expect(a).toMatchObject({ type: 'SYSTEM', accountNumber: number, customerId: null, status: 'ACTIVE' });
  });
});

describe('nexus-card biller removed (TD §9.2 item 6)', () => {
  it('is absent from the billers table and from GET /banking/billers after migrate + boot', async () => {
    expect(await ctx.prisma.biller.findUnique({ where: { id: 'nexus-card' } })).toBeNull();
    const c = await newCustomer(ctx, 'Bil');
    const r = await call(ctx, c.id, 'GET', '/banking/billers');
    expect(r.status).toBe(200);
    expect(r.body.map((b: { id: string }) => b.id)).not.toContain('nexus-card');
    expect(r.body.length).toBeGreaterThan(0);
  });
});
