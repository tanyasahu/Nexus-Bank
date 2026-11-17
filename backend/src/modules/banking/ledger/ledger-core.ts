import { BankingRuleError } from '../common/rule-error';

export interface AccountState {
  id: string;
  balancePaise: bigint;
  overdraftLimitPaise: bigint;
  holdPaise: bigint;
  isSystem: boolean;
  status: 'ACTIVE' | 'CLOSED';
}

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
export function applyLines(accounts: Map<string, AccountState>, lines: LedgerLine[]) {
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
  return { newBalances: running, balanceAfter };
}
