import { Prisma } from '@prisma/client';
import { AccountsService } from './accounts.service';

/**
 * Regression: two same-name customers activating concurrently both picked
 * the same free UPI id (lookup-then-insert under per-customer locks) and the
 * loser's account opening failed with P2002 → 500 on /banking/*.
 * openInitial must retry the (idempotent) opening transaction on P2002.
 */
describe('AccountsService.openInitial retry on unique-constraint clash', () => {
  const p2002 = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });

  function service() {
    const svc = new AccountsService({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const once = jest.fn();
    (svc as unknown as { openInitialOnce: jest.Mock }).openInitialOnce = once;
    return { svc, once };
  }

  it('retries after a P2002 clash and returns the successful result', async () => {
    const { svc, once } = service();
    once.mockRejectedValueOnce(p2002()).mockResolvedValueOnce({ id: 'acct-1' });
    await expect(svc.openInitial('cust-1')).resolves.toEqual({ id: 'acct-1' });
    expect(once).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    const { svc, once } = service();
    once.mockRejectedValue(new Error('db down'));
    await expect(svc.openInitial('cust-1')).rejects.toThrow('db down');
    expect(once).toHaveBeenCalledTimes(1);
  });

  it('gives up after 5 attempts of persistent clashes', async () => {
    const { svc, once } = service();
    once.mockRejectedValue(p2002());
    await expect(svc.openInitial('cust-1')).rejects.toMatchObject({ code: 'P2002' });
    expect(once).toHaveBeenCalledTimes(5);
  });
});
