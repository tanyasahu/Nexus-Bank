import { AccountType, JournalType } from '@prisma/client';
import { BankingRuleError } from '../common/rule-error';

export interface AccountState {
  id: string;
  balancePaise: bigint;
  overdraftLimitPaise: bigint;
  holdPaise: bigint;
  isSystem: boolean;
  /** Needed for the CREDIT_CARD overpayment invariant (cards-loans-deposits TD §4.1). */
  type: AccountType;
  status: 'ACTIVE' | 'CLOSED';
  /** Owner's customer status (ADR-0029): NONE for system accounts and ACTIVE customers. */
  restriction: 'NONE' | 'DEBIT_FROZEN' | 'TOTAL_FROZEN';
}

const FREEZABLE = new Set<AccountType>(['SAVINGS', 'CURRENT', 'SALARY', 'CREDIT_CARD']);

export interface LedgerLine {
  accountId: string;
  /** + credit, − debit, in paise. */
  amountPaise: bigint;
  narration: string;
}

/**
 * Pure double-entry validation (ADR-0014). Given the locked current state of
 * every account touched, checks the entry and returns resulting balances.
 * LedgerService is the only caller; it persists the result in one transaction.
 */
export function applyLines(accounts: Map<string, AccountState>, lines: LedgerLine[], journalType: JournalType) {
  if (lines.length < 2 || lines.some((l) => l.amountPaise === 0n)) {
    throw new BankingRuleError('LEDGER_INVALID', 'A journal entry needs at least two non-zero lines.');
  }
  if (lines.reduce((sum, l) => sum + l.amountPaise, 0n) !== 0n) {
    throw new BankingRuleError('LEDGER_UNBALANCED', 'Journal entry lines must sum to zero.');
  }

  const running = new Map<string, bigint>();
  for (const line of lines) {
    const account = accounts.get(line.accountId);
    if (!account) throw new BankingRuleError('LEDGER_INVALID', `Unknown account ${line.accountId}.`);
    if (account.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
    running.set(line.accountId, running.get(line.accountId) ?? account.balancePaise);
  }

  // Customer freeze (TD §6.3, ADR-0029), on the NET movement per account so a
  // loan disbursal (credit P, debit fee F) still lands on a debit-frozen account.
  const netMove = new Map<string, bigint>();
  for (const line of lines) netMove.set(line.accountId, (netMove.get(line.accountId) ?? 0n) + line.amountPaise);
  if (journalType !== 'REVERSAL') {
    for (const [id, delta] of netMove) {
      const a = accounts.get(id)!;
      if (!FREEZABLE.has(a.type)) continue;
      if (a.restriction === 'TOTAL_FROZEN') {
        throw new BankingRuleError('ACCOUNT_FROZEN', 'Your account is frozen. Please contact NEXUS support.');
      }
      if (a.restriction === 'DEBIT_FROZEN' && delta < 0n && journalType !== 'FEE') {
        throw new BankingRuleError('DEBIT_FROZEN', 'Payments from your account are on hold. Please contact NEXUS support.');
      }
    }
  }

  // Funds check on the net movement per account, so amount + fee is checked together.
  const net = new Map<string, bigint>();
  for (const line of lines) net.set(line.accountId, (net.get(line.accountId) ?? 0n) + line.amountPaise);
  for (const [id, delta] of net) {
    const a = accounts.get(id)!;
    if (a.isSystem || delta >= 0n) continue;
    const availableAfter = a.balancePaise + delta + a.overdraftLimitPaise - a.holdPaise;
    if (availableAfter < 0n) {
      throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.');
    }
  }

  const balanceAfter: bigint[] = [];
  for (const line of lines) {
    const next = running.get(line.accountId)! + line.amountPaise;
    running.set(line.accountId, next);
    balanceAfter.push(next);
  }
  // No card overpayment (cards-loans-deposits TD §4.1, ADR-0025 §1): a CREDIT_CARD
  // balance is the negative of what is owed, so it may never end above 0. This
  // runs on state read after LedgerService locked every touched account, so it
  // holds when concurrent bill payments each fit the outstanding but not together.
  for (const [id, balance] of running) {
    if (accounts.get(id)!.type === 'CREDIT_CARD' && balance > 0n) {
      throw new BankingRuleError('CARD_OVERPAYMENT', 'This is more than you owe on the card.');
    }
  }
  return { newBalances: running, balanceAfter };
}
