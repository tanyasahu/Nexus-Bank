import * as crypto from 'crypto';

/** API boundary: BigInt paise → JSON number (safe below ~₹90 trillion). */
export const toNum = (paise: bigint | null | undefined): number | null =>
  paise === null || paise === undefined ? null : Number(paise);

export const rupeesToPaise = (rupees: number) => BigInt(Math.round(rupees * 100));

export const maskAccount = (accountNumber: string) => `XXXX XXXX ${accountNumber.slice(-4)}`;

const digits = (n: number) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');

/** Customer-facing reference, e.g. NXB2611120048213 (format from the UI reference). */
export function newReference(now: Date): string {
  const yymmdd = now.toISOString().slice(2, 10).replace(/-/g, '');
  return `NXB${yymmdd}${digits(8)}`;
}

/** Simulated rail reference (UTR) for external payments — never a real one. */
export const newUtr = () => digits(12);

/** Bank accounts (SAVINGS/CURRENT/SALARY): numeric, "50" + 10 digits. */
export const newAccountNumber = () => `50${digits(10)}`;

/**
 * Module 03 ledger accounts are deliberately non-numeric so they can never
 * match a numeric payee/account-number lookup (cards-loans-deposits TD §7,
 * §9.2 item 2). CREDIT_CARD: "CC-" + 8 random digits (caller ensures unique).
 */
export const newCreditCardAccountNumber = () => `CC-${digits(8)}`;

/** DEPOSIT ledger account number: "DP-" + the deposit number (TD §7). */
export const depositAccountNumber = (depositNumber: string) => `DP-${depositNumber}`;

export const newCustomerNumber = () => `NX${digits(8)}`;

/** Indian Standard Time calendar date of an instant, as YYYY-MM-DD. */
export function istDate(d: Date): string {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Start of the IST calendar day containing `d`, as a UTC instant. */
export function istStartOfDay(d: Date): Date {
  return new Date(Date.parse(`${istDate(d)}T00:00:00+05:30`));
}
