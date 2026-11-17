import { InterestService } from './interest.service';

describe('InterestService.run — audit', () => {
  it('writes an INTEREST_CREDITED audit entry for every quarter-end credit', async () => {
    const account = {
      id: 'acc-1',
      customerId: 'c1',
      type: 'SAVINGS',
      status: 'ACTIVE',
      balancePaise: 10_000_000n, // ₹1,00,000
      interestRateBps: 350,
      accruedMilliPaise: 0n,
      lastAccruedOn: new Date('2026-08-01T00:00:00Z'),
      openedAt: new Date('2026-08-01T00:00:00Z'),
    };
    const prisma = { account: { findMany: jest.fn(async () => [account]), update: jest.fn() } };
    const ledger = { post: jest.fn(async () => ({ id: 'je-1', reference: 'NXB1' })) };
    const bootstrap = { systemAccountId: jest.fn(async () => 'sys-interest') };
    const notifications = { notify: jest.fn() };
    const clock = { now: () => new Date('2026-10-02T06:00:00Z') }; // past the 30 Sep quarter end
    const audit = { write: jest.fn() };
    const svc = new InterestService(prisma as never, ledger as never, bootstrap as never, notifications as never, clock as never, audit as never);

    await svc.run();

    expect(ledger.post).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'c1',
        actorType: 'SYSTEM',
        action: 'INTEREST_CREDITED',
        metadata: expect.objectContaining({ accountId: 'acc-1', journalEntryId: 'je-1' }),
      }),
    );
  });
});
