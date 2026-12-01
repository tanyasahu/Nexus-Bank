import { CustomerStatus } from '@prisma/client';
import { closeBlockers, customerStatusMachine, CloseFacts } from './customer-status.machine';

const ALL: CustomerStatus[] = ['ACTIVE', 'DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED'];

// TD §3.1 transition table: rows = from, columns = to.
const TABLE: Record<CustomerStatus, Record<CustomerStatus, boolean>> = {
  ACTIVE: { ACTIVE: false, DEBIT_FROZEN: true, TOTAL_FROZEN: true, CLOSED: true },
  DEBIT_FROZEN: { ACTIVE: true, DEBIT_FROZEN: false, TOTAL_FROZEN: true, CLOSED: true },
  TOTAL_FROZEN: { ACTIVE: true, DEBIT_FROZEN: true, TOTAL_FROZEN: false, CLOSED: true },
  CLOSED: { ACTIVE: false, DEBIT_FROZEN: false, TOTAL_FROZEN: false, CLOSED: false },
};

describe('customerStatusMachine.canTransition (TD §3.1)', () => {
  for (const from of ALL) {
    for (const to of ALL) {
      it(`${from} -> ${to} is ${TABLE[from][to] ? 'allowed' : 'rejected'}`, () => {
        expect(customerStatusMachine.canTransition(from, to)).toBe(TABLE[from][to]);
      });
    }
  }
  it('CLOSED is terminal and same-state is invalid', () => {
    expect(ALL.filter((t) => customerStatusMachine.canTransition('CLOSED', t))).toEqual([]);
    expect(ALL.filter((t) => customerStatusMachine.canTransition(t, t))).toEqual([]);
  });
  it('lists the legal targets', () => {
    expect(customerStatusMachine.targetsFrom('ACTIVE')).toEqual(['DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED']);
    expect(customerStatusMachine.targetsFrom('CLOSED')).toEqual([]);
  });
});

const clean: CloseFacts = { accounts: [{ balancePaise: 0n, holdPaise: 0n }], activeLoans: 0, activeDeposits: 0, paymentsInFlight: 0, openApplications: 0 };

describe('closeBlockers (TD §3.1)', () => {
  it('is empty when nothing is outstanding', () => {
    expect(closeBlockers(clean)).toEqual([]);
  });
  it('BALANCE_NOT_ZERO sums absolute balances of every account (a card debt counts)', () => {
    const b = closeBlockers({ ...clean, accounts: [{ balancePaise: 500n, holdPaise: 0n }, { balancePaise: -300n, holdPaise: 0n }, { balancePaise: 0n, holdPaise: 0n }] });
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ code: 'BALANCE_NOT_ZERO', amountPaise: 800 });
    expect(typeof b[0].message).toBe('string');
  });
  it('HOLD_PRESENT when any account has a hold', () => {
    expect(closeBlockers({ ...clean, accounts: [{ balancePaise: 0n, holdPaise: 1n }] }).map((x) => x.code)).toEqual(['HOLD_PRESENT']);
  });
  it('ACTIVE_LOAN, ACTIVE_DEPOSIT, PAYMENT_IN_FLIGHT, OPEN_APPLICATION carry a count', () => {
    expect(closeBlockers({ ...clean, activeLoans: 2 })).toEqual([expect.objectContaining({ code: 'ACTIVE_LOAN', count: 2 })]);
    expect(closeBlockers({ ...clean, activeDeposits: 1 })).toEqual([expect.objectContaining({ code: 'ACTIVE_DEPOSIT', count: 1 })]);
    expect(closeBlockers({ ...clean, paymentsInFlight: 3 })).toEqual([expect.objectContaining({ code: 'PAYMENT_IN_FLIGHT', count: 3 })]);
    expect(closeBlockers({ ...clean, openApplications: 4 })).toEqual([expect.objectContaining({ code: 'OPEN_APPLICATION', count: 4 })]);
  });
  it('reports several blockers in the table order', () => {
    const b = closeBlockers({ accounts: [{ balancePaise: 10n, holdPaise: 5n }], activeLoans: 1, activeDeposits: 1, paymentsInFlight: 1, openApplications: 1 });
    expect(b.map((x) => x.code)).toEqual(['BALANCE_NOT_ZERO', 'HOLD_PRESENT', 'ACTIVE_LOAN', 'ACTIVE_DEPOSIT', 'PAYMENT_IN_FLIGHT', 'OPEN_APPLICATION']);
  });
});
