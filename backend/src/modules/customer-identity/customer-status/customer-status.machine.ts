import { CustomerStatus } from '@prisma/client';

export type CloseBlockerCode = 'BALANCE_NOT_ZERO' | 'HOLD_PRESENT' | 'ACTIVE_LOAN' | 'ACTIVE_DEPOSIT' | 'PAYMENT_IN_FLIGHT' | 'OPEN_APPLICATION';

export interface CloseBlocker {
  code: CloseBlockerCode;
  message: string;
  count?: number;
  amountPaise?: number;
}

/** Facts loaded by CustomerStatusService (bank + credit-card accounts only; deposit accounts are already closed). */
export interface CloseFacts {
  accounts: { balancePaise: bigint; holdPaise: bigint }[];
  activeLoans: number;
  activeDeposits: number;
  paymentsInFlight: number;
  openApplications: number;
}

const ORDER: CustomerStatus[] = ['ACTIVE', 'DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED'];

/** TD §3.1: any non-closed status may move to any other; CLOSED is terminal. Closing also needs closeBlockers = []. */
export const customerStatusMachine = {
  canTransition(from: CustomerStatus, to: CustomerStatus): boolean {
    return from !== 'CLOSED' && from !== to;
  },
  targetsFrom(from: CustomerStatus): CustomerStatus[] {
    return ORDER.filter((to) => customerStatusMachine.canTransition(from, to));
  },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Pure over loaded rows (TD §3.1 "Close blockers"), in table order. */
export function closeBlockers(f: CloseFacts): CloseBlocker[] {
  const out: CloseBlocker[] = [];
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const nonZero = f.accounts.filter((a) => a.balancePaise !== 0n);
  if (nonZero.length) {
    const total = nonZero.reduce((s, a) => s + abs(a.balancePaise), 0n);
    out.push({ code: 'BALANCE_NOT_ZERO', message: 'An account still has a balance or an amount owed. Every balance must be zero.', amountPaise: Number(total) });
  }
  const holds = f.accounts.filter((a) => a.holdPaise > 0n).length;
  if (holds) out.push({ code: 'HOLD_PRESENT', message: 'An account has funds on hold.', count: holds });
  if (f.activeLoans) out.push({ code: 'ACTIVE_LOAN', message: `${plural(f.activeLoans, 'active loan', 'active loans')} must be closed first.`, count: f.activeLoans });
  if (f.activeDeposits) out.push({ code: 'ACTIVE_DEPOSIT', message: `${plural(f.activeDeposits, 'active deposit', 'active deposits')} must be closed first.`, count: f.activeDeposits });
  if (f.paymentsInFlight) out.push({ code: 'PAYMENT_IN_FLIGHT', message: `${plural(f.paymentsInFlight, 'payment is', 'payments are')} still in progress.`, count: f.paymentsInFlight });
  if (f.openApplications) out.push({ code: 'OPEN_APPLICATION', message: `${plural(f.openApplications, 'application is', 'applications are')} still open.`, count: f.openApplications });
  return out;
}
