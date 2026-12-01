import { NotFoundException } from '@nestjs/common';
import { AdminContext } from '../admin-rbac/admin-identity';
import { CustomerStatusService } from './customer-status.service';

const admin = (permissions: string[]): AdminContext => ({ id: 'adm-x', name: 'X', roleCode: 'OPERATIONS_MANAGER', roleName: 'Operations Manager', permissions });

/** A fake transaction client that records every call, so check order and "nothing written" can be asserted. */
function fixture(customer: Record<string, unknown> | null) {
  const calls: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async () => void calls.push('advisory-lock')),
    $queryRaw: jest.fn(async () => void calls.push('row-lock')),
    customer: {
      findUnique: jest.fn(async () => customer),
      update: jest.fn(async () => void calls.push('customer.update')),
    },
    account: { findMany: jest.fn(async () => []), update: jest.fn() },
    card: { findMany: jest.fn(async () => []), update: jest.fn() },
    scheduledTransfer: { findMany: jest.fn(async () => []), update: jest.fn() },
    loan: { count: jest.fn(async () => 0) },
    deposit: { count: jest.fn(async () => 0) },
    payment: { count: jest.fn(async () => 0) },
    application: { count: jest.fn(async () => 0) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const audit = { write: jest.fn(async () => void calls.push('audit')) };
  const notifications = { notify: jest.fn(async () => void calls.push('notify')) };
  const clock = { now: () => new Date('2026-11-18T05:00:00Z') };
  const svc = new CustomerStatusService(prisma as never, audit as never, notifications as never, clock as never);
  return { svc, prisma, tx, audit, calls };
}

const active = { id: 'c1', activated: true, status: 'ACTIVE' };

describe('CustomerStatusService.change', () => {
  it('checks the permission before taking any lock or opening a transaction (TD §4.3)', async () => {
    const f = fixture(active);
    await expect(f.svc.change(admin(['customers.status']), 'c1', 'CLOSED', 'reason')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    await expect(f.svc.change(admin(['customers.close']), 'c1', 'DEBIT_FROZEN', 'reason')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    await expect(f.svc.change(admin([]), 'c1', 'ACTIVE', 'reason')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
    expect(f.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('locks in order (advisory, customer row, accounts) before reading the status', async () => {
    const f = fixture(active);
    await f.svc.change(admin(['customers.status']), 'c1', 'DEBIT_FROZEN', 'reason');
    expect(f.calls.slice(0, 3)).toEqual(['advisory-lock', 'row-lock', 'row-lock']);
    expect(f.calls.indexOf('customer.update')).toBeGreaterThan(2);
  });

  it('404 for an unknown customer', async () => {
    const f = fixture(null);
    await expect(f.svc.change(admin(['customers.status']), 'c1', 'DEBIT_FROZEN', 'reason')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('check order: CUSTOMER_NOT_ACTIVATED, then INVALID_TRANSITION, then CLOSE_BLOCKED; none writes or audits', async () => {
    const ops = admin(['customers.status', 'customers.close']);
    const notActivated = fixture({ ...active, activated: false, status: 'CLOSED' });
    await expect(notActivated.svc.change(ops, 'c1', 'ACTIVE', 'reason')).rejects.toMatchObject({ response: { code: 'CUSTOMER_NOT_ACTIVATED' } });
    const invalid = fixture({ ...active, status: 'CLOSED' });
    await expect(invalid.svc.change(ops, 'c1', 'ACTIVE', 'reason')).rejects.toMatchObject({ response: { code: 'INVALID_TRANSITION' } });
    const blocked = fixture(active);
    blocked.tx.loan.count.mockResolvedValue(2);
    await expect(blocked.svc.change(ops, 'c1', 'CLOSED', 'reason')).rejects.toMatchObject({ response: { code: 'CLOSE_BLOCKED', blockers: [expect.objectContaining({ code: 'ACTIVE_LOAN', count: 2 })] } });
    for (const f of [notActivated, invalid, blocked]) {
      expect(f.tx.customer.update).not.toHaveBeenCalled();
      expect(f.audit.write).not.toHaveBeenCalled();
    }
  });

  it('a freeze writes the status, the audit row and one notification', async () => {
    const f = fixture(active);
    const r = await f.svc.change(admin(['customers.status']), 'c1', 'TOTAL_FROZEN', 'because');
    expect(r).toEqual({ customerId: 'c1', from: 'ACTIVE', to: 'TOTAL_FROZEN' });
    expect(f.tx.customer.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { status: 'TOTAL_FROZEN', statusReason: 'because', statusChangedAt: new Date('2026-11-18T05:00:00Z'), statusChangedById: 'adm-x' },
    });
    expect(f.audit.write).toHaveBeenCalledTimes(1);
    expect(f.audit.write.mock.calls[0] as unknown[]).toEqual([
      expect.objectContaining({ action: 'CUSTOMER_STATUS_CHANGED', reason: 'because', customerId: 'c1', actorId: 'adm-x', metadata: expect.objectContaining({ from: 'ACTIVE', to: 'TOTAL_FROZEN', adminId: 'adm-x' }) }),
      f.tx,
    ]);
    expect(f.calls.filter((c) => c === 'notify')).toHaveLength(1);
  });

  it('close effects: accounts closed, cards blocked as DAMAGED without replacement, schedules cancelled, one audit row each', async () => {
    const f = fixture(active);
    f.tx.account.findMany.mockImplementation(async (args?: { select?: unknown }) => (args?.select && 'id' in (args.select as object) ? ([{ id: 'a1' }, { id: 'a2' }] as never) : ([] as never)));
    f.tx.card.findMany.mockResolvedValue([{ id: 'k1', panLast4: '4417' }] as never);
    f.tx.scheduledTransfer.findMany.mockResolvedValue([{ id: 's1' }] as never);
    const r = await f.svc.change(admin(['customers.close']), 'c1', 'CLOSED', 'at request');
    expect(r.closed).toEqual({ accountsClosed: 2, cardsBlocked: 1, schedulesCancelled: 1 });
    expect(f.tx.card.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: expect.objectContaining({ status: 'BLOCKED', blockReason: 'DAMAGED', activeDebitForAccountId: null }) });
    expect(f.tx.scheduledTransfer.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { status: 'CANCELLED' } });
    const actions = f.audit.write.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action);
    expect(actions.sort()).toEqual(['ACCOUNT_CLOSED', 'ACCOUNT_CLOSED', 'CARD_BLOCKED', 'CUSTOMER_STATUS_CHANGED', 'SCHEDULED_TRANSFER_CANCELLED']);
    expect(f.calls).not.toContain('notify');
  });
});

describe('guards for other modules', () => {
  const svcWith = (status: string | null) => {
    const prisma = { customer: { findUnique: jest.fn(async () => (status ? { status } : null)) } };
    return new CustomerStatusService(prisma as never, {} as never, {} as never, {} as never);
  };
  const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => (e.response?.code as string) ?? e.constructor.name);

  it('assertActive passes only ACTIVE (everything else is CUSTOMER_RESTRICTED)', async () => {
    expect(await code(svcWith('ACTIVE').assertActive('c'))).toBe('OK');
    for (const s of ['DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED']) expect(await code(svcWith(s).assertActive('c'))).toBe('CUSTOMER_RESTRICTED');
  });
  it('assertCanDebit: ACTIVE ok, DEBIT_FROZEN, ACCOUNT_FROZEN for total freeze', async () => {
    expect(await code(svcWith('ACTIVE').assertCanDebit('c'))).toBe('OK');
    expect(await code(svcWith('DEBIT_FROZEN').assertCanDebit('c'))).toBe('DEBIT_FROZEN');
    expect(await code(svcWith('TOTAL_FROZEN').assertCanDebit('c'))).toBe('ACCOUNT_FROZEN');
  });
  it('assertCanCredit: only TOTAL_FROZEN refuses (ACCOUNT_FROZEN)', async () => {
    expect(await code(svcWith('ACTIVE').assertCanCredit('c'))).toBe('OK');
    expect(await code(svcWith('DEBIT_FROZEN').assertCanCredit('c'))).toBe('OK');
    expect(await code(svcWith('TOTAL_FROZEN').assertCanCredit('c'))).toBe('ACCOUNT_FROZEN');
  });
  it('an unknown customer is a 404', async () => {
    expect(await code(svcWith(null).assertCanDebit('c'))).toBe('NotFoundException');
  });
});
