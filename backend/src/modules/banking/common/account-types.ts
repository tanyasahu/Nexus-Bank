import { AccountType } from '@prisma/client';

/**
 * THE definition of "customer bank account" (cards-loans-deposits technical
 * design §1, §9.2 item 1; ADR-0025 §1). Every rule that means a bank account
 * — account lists, the open-account limit, statements, payment and schedule
 * sources, own-account transfer targets, payee lookup/add, UPI resolution,
 * the savings-interest job, overview totals — uses this set. CREDIT_CARD and
 * DEPOSIT ledger accounts (Module 03) and SYSTEM accounts are never in it.
 */
export const BANK_ACCOUNT_TYPES = ['SAVINGS', 'CURRENT', 'SALARY'] as const satisfies readonly AccountType[];

export type BankAccountType = (typeof BANK_ACCOUNT_TYPES)[number];

export const isBankAccountType = (type: AccountType | string): type is BankAccountType =>
  (BANK_ACCOUNT_TYPES as readonly string[]).includes(type);

/** Prisma `where.type` filter for bank accounts. */
export const bankAccountTypeFilter = (): { in: AccountType[] } => ({ in: [...BANK_ACCOUNT_TYPES] });
