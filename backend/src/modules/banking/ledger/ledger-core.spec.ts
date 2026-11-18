import { JournalType } from '@prisma/client';
import { applyLines as applyLinesCore, AccountState } from './ledger-core';
import { LedgerLine } from './ledger-core';
import { BankingRuleError } from '../common/rule-error';

const applyLines = (accounts: Map<string, AccountState>, lines: LedgerLine[], type: JournalType = 'TRANSFER') => applyLinesCore(accounts, lines, type);

const acct = (id: string, balance: bigint, extra: Partial<AccountState> = {}): AccountState => ({
  id,
  balancePaise: balance,
  overdraftLimitPaise: 0n,
  holdPaise: 0n,
  isSystem: false,
  type: extra.isSystem ? 'SYSTEM' : 'SAVINGS',
  status: 'ACTIVE',
  restriction: 'NONE',
  ...extra,
});

function code(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    return (e as BankingRuleError).code;
  }
  return 'NO_ERROR';
}

describe('applyLines (ADR-0014 double-entry rules)', () => {
  it('moves money between two accounts and reports balance after each line', () => {
    const accounts = new Map([
      ['a', acct('a', 10_000n)],
      ['b', acct('b', 0n)],
    ]);
    const result = applyLines(accounts, [
      { accountId: 'a', amountPaise: -2_500n, narration: 'to b' },
      { accountId: 'b', amountPaise: 2_500n, narration: 'from a' },
    ]);
    expect(result.newBalances.get('a')).toBe(7_500n);
    expect(result.newBalances.get('b')).toBe(2_500n);
    expect(result.balanceAfter).toEqual([7_500n, 2_500n]);
  });

  it('rejects entries that do not sum to zero', () => {
    const accounts = new Map([['a', acct('a', 10_000n)], ['b', acct('b', 0n)]]);
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'a', amountPaise: -100n, narration: '' },
          { accountId: 'b', amountPaise: 99n, narration: '' },
        ]),
      ),
    ).toBe('LEDGER_UNBALANCED');
  });

  it('rejects single-line and zero-amount postings', () => {
    const accounts = new Map([['a', acct('a', 10_000n)], ['b', acct('b', 0n)]]);
    expect(code(() => applyLines(accounts, [{ accountId: 'a', amountPaise: 0n, narration: '' }]))).toBe(
      'LEDGER_INVALID',
    );
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'a', amountPaise: 0n, narration: '' },
          { accountId: 'b', amountPaise: 0n, narration: '' },
        ]),
      ),
    ).toBe('LEDGER_INVALID');
  });

  it('blocks a customer debit beyond available balance', () => {
    const accounts = new Map([['a', acct('a', 1_000n)], ['b', acct('b', 0n)]]);
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'a', amountPaise: -1_001n, narration: '' },
          { accountId: 'b', amountPaise: 1_001n, narration: '' },
        ]),
      ),
    ).toBe('INSUFFICIENT_FUNDS');
  });

  it('counts overdraft as available and holds as unavailable', () => {
    const accounts = new Map([
      ['cur', acct('cur', 0n, { overdraftLimitPaise: 20_000_000n })],
      ['held', acct('held', 5_000n, { holdPaise: 4_000n })],
      ['b', acct('b', 0n)],
    ]);
    // Current account can go to -₹2,00,000.
    const ok = applyLines(accounts, [
      { accountId: 'cur', amountPaise: -20_000_000n, narration: '' },
      { accountId: 'b', amountPaise: 20_000_000n, narration: '' },
    ]);
    expect(ok.newBalances.get('cur')).toBe(-20_000_000n);
    // ₹50 balance with ₹40 on hold leaves ₹10 available.
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'held', amountPaise: -1_001n, narration: '' },
          { accountId: 'b', amountPaise: 1_001n, narration: '' },
        ]),
      ),
    ).toBe('INSUFFICIENT_FUNDS');
  });

  it('lets system accounts go negative (funding, clearing)', () => {
    const accounts = new Map([
      ['fund', acct('fund', 0n, { isSystem: true })],
      ['a', acct('a', 0n)],
    ]);
    const r = applyLines(accounts, [
      { accountId: 'fund', amountPaise: -10_000_000n, narration: '' },
      { accountId: 'a', amountPaise: 10_000_000n, narration: '' },
    ]);
    expect(r.newBalances.get('fund')).toBe(-10_000_000n);
  });

  it('rejects postings to closed accounts', () => {
    const accounts = new Map([['a', acct('a', 10_000n)], ['c', acct('c', 0n, { status: 'CLOSED' })]]);
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'a', amountPaise: -1n, narration: '' },
          { accountId: 'c', amountPaise: 1n, narration: '' },
        ]),
      ),
    ).toBe('ACCOUNT_CLOSED');
  });

  it('nets multiple lines on one account (amount + fee) before the funds check', () => {
    const accounts = new Map([
      ['a', acct('a', 10_590n)],
      ['ext', acct('ext', 0n, { isSystem: true })],
      ['fee', acct('fee', 0n, { isSystem: true })],
    ]);
    const r = applyLines(accounts, [
      { accountId: 'a', amountPaise: -10_000n, narration: 'transfer' },
      { accountId: 'a', amountPaise: -590n, narration: 'fee' },
      { accountId: 'ext', amountPaise: 10_000n, narration: '' },
      { accountId: 'fee', amountPaise: 590n, narration: '' },
    ]);
    expect(r.newBalances.get('a')).toBe(0n);
    expect(r.balanceAfter.slice(0, 2)).toEqual([590n, 0n]);
  });
});

// [B3] cards-loans-deposits technical-design §4.1, §9.2 item 3, §13 "Ledger core".
describe('applyLines — no card overpayment (CREDIT_CARD balance can never go above 0)', () => {
  const card = (balance: bigint) => acct('cc', balance, { type: 'CREDIT_CARD', overdraftLimitPaise: 30_000_000n });
  const pay = (accounts: Map<string, AccountState>, amount: bigint) =>
    applyLines(accounts, [
      { accountId: 'sav', amountPaise: -amount, narration: 'Card bill' },
      { accountId: 'cc', amountPaise: amount, narration: 'Payment received' },
    ]);

  it('allows paying exactly the outstanding amount (balance → 0)', () => {
    const accounts = new Map([['sav', acct('sav', 100_000n)], ['cc', card(-10_000n)]]);
    expect(pay(accounts, 10_000n).newBalances.get('cc')).toBe(0n);
  });

  it('rejects a payment 1 paisa above the outstanding amount with CARD_OVERPAYMENT', () => {
    const accounts = new Map([['sav', acct('sav', 100_000n)], ['cc', card(-10_000n)]]);
    expect(code(() => pay(accounts, 10_001n))).toBe('CARD_OVERPAYMENT');
  });

  it('checks the resulting balance of the whole entry, not each line', () => {
    const accounts = new Map([['sav', acct('sav', 100_000n)], ['cc', card(-10_000n)]]);
    // +12,000 then −2,000 on the card nets to 0: allowed.
    const r = applyLines(accounts, [
      { accountId: 'sav', amountPaise: -10_000n, narration: '' },
      { accountId: 'cc', amountPaise: 12_000n, narration: '' },
      { accountId: 'cc', amountPaise: -2_000n, narration: '' },
    ]);
    expect(r.newBalances.get('cc')).toBe(0n);
  });

  it('does not affect DEPOSIT or SAVINGS accounts going positive', () => {
    const accounts = new Map([
      ['sav', acct('sav', 100_000n)],
      ['dep', acct('dep', 0n, { type: 'DEPOSIT' })],
      ['sav2', acct('sav2', 0n)],
    ]);
    const r = applyLines(accounts, [
      { accountId: 'sav', amountPaise: -60_000n, narration: '' },
      { accountId: 'dep', amountPaise: 50_000n, narration: '' },
      { accountId: 'sav2', amountPaise: 10_000n, narration: '' },
    ]);
    expect(r.newBalances.get('dep')).toBe(50_000n);
    expect(r.newBalances.get('sav2')).toBe(10_000n);
  });
});

describe('applyLines: customer status freeze rule (TD §6.3, ADR-0029)', () => {
  const pair = (a: Partial<AccountState>, b: Partial<AccountState> = {}) =>
    new Map([
      ['a', acct('a', 100_000n, a)],
      ['b', acct('b', 100_000n, b)],
    ]);
  const aToB = (n: bigint) => [
    { accountId: 'a', amountPaise: -n, narration: '' },
    { accountId: 'b', amountPaise: n, narration: '' },
  ];

  it('TOTAL_FROZEN rejects a debit on the account', () => {
    expect(code(() => applyLines(pair({ restriction: 'TOTAL_FROZEN' }), aToB(100n)))).toBe('ACCOUNT_FROZEN');
  });
  it('TOTAL_FROZEN rejects a credit-only entry for the frozen account', () => {
    expect(code(() => applyLines(pair({}, { restriction: 'TOTAL_FROZEN' }), aToB(100n)))).toBe('ACCOUNT_FROZEN');
  });
  it('DEBIT_FROZEN rejects a net-negative entry', () => {
    expect(code(() => applyLines(pair({ restriction: 'DEBIT_FROZEN' }), aToB(100n)))).toBe('DEBIT_FROZEN');
  });
  it('DEBIT_FROZEN allows a net-positive (incoming) entry', () => {
    expect(code(() => applyLines(pair({}, { restriction: 'DEBIT_FROZEN' }), aToB(100n)))).toBe('NO_ERROR');
  });
  it('DEBIT_FROZEN allows the loan-disbursal shape (credit P, debit fee F, net positive)', () => {
    const accounts = new Map([
      ['a', acct('a', 0n, { restriction: 'DEBIT_FROZEN' })],
      ['loan', acct('loan', 0n, { isSystem: true })],
    ]);
    const lines = [
      { accountId: 'loan', amountPaise: -1_000n, narration: '' },
      { accountId: 'a', amountPaise: 1_000n, narration: 'P' },
      { accountId: 'a', amountPaise: -100n, narration: 'F' },
      { accountId: 'loan', amountPaise: 100n, narration: '' },
    ];
    expect(code(() => applyLines(accounts, lines, 'LOAN_DISBURSAL'))).toBe('NO_ERROR');
  });
  it('DEBIT_FROZEN allows a FEE entry', () => {
    expect(code(() => applyLines(pair({ restriction: 'DEBIT_FROZEN' }), aToB(100n), 'FEE'))).toBe('NO_ERROR');
  });
  it('REVERSAL is exempt from both freezes', () => {
    expect(code(() => applyLines(pair({ restriction: 'TOTAL_FROZEN' }, { restriction: 'DEBIT_FROZEN' }), aToB(100n), 'REVERSAL'))).toBe('NO_ERROR');
  });
  it('SYSTEM and DEPOSIT accounts are exempt', () => {
    const accounts = new Map([
      ['sys', acct('sys', 100_000n, { isSystem: true, restriction: 'TOTAL_FROZEN' })],
      ['dep', acct('dep', 100_000n, { type: 'DEPOSIT', restriction: 'TOTAL_FROZEN' })],
    ]);
    expect(
      code(() =>
        applyLines(accounts, [
          { accountId: 'sys', amountPaise: -100n, narration: '' },
          { accountId: 'dep', amountPaise: 100n, narration: '' },
        ]),
      ),
    ).toBe('NO_ERROR');
  });
  it('a CREDIT_CARD purchase is blocked by DEBIT_FROZEN', () => {
    const accounts = new Map([
      ['cc', acct('cc', 0n, { type: 'CREDIT_CARD', overdraftLimitPaise: 1_000_000n, restriction: 'DEBIT_FROZEN' })],
      ['settle', acct('settle', 0n, { isSystem: true })],
    ]);
    expect(
      code(() =>
        applyLines(
          accounts,
          [
            { accountId: 'cc', amountPaise: -500n, narration: '' },
            { accountId: 'settle', amountPaise: 500n, narration: '' },
          ],
          'CARD_PURCHASE',
        ),
      ),
    ).toBe('DEBIT_FROZEN');
  });
  it('an entry touching one frozen and one unfrozen customer is rejected', () => {
    expect(code(() => applyLines(pair({ restriction: 'DEBIT_FROZEN' }, { restriction: 'NONE' }), aToB(100n)))).toBe('DEBIT_FROZEN');
  });
  it('checks the frozen state before the funds check', () => {
    expect(code(() => applyLines(pair({ restriction: 'DEBIT_FROZEN' }), aToB(900_000n)))).toBe('DEBIT_FROZEN');
  });
});
