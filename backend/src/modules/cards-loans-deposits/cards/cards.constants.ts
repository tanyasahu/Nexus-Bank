/** Card reference data (cards-loans-deposits TD §5.2, §8; ADR-0019, ADR-0020 §1). Texts verbatim from the UI reference. */
import { CardProduct } from '@prisma/client';

export const CARD_PRODUCT_NAMES: Record<CardProduct, string> = {
  PLATINUM_DEBIT: 'Platinum Debit Card',
  BUSINESS_DEBIT: 'Business Debit Card',
  SIGNATURE_CREDIT: 'Signature Credit Card',
};

/** GET /cards/products — the "Apply for a card" list (credit cards only; debit cards are automatic, ADR-0019 §1). */
export const CARD_PRODUCTS = [
  {
    code: 'CC_SIGNATURE',
    name: 'Signature Credit Card',
    kind: 'CREDIT',
    joiningFeePaise: 250_000,
    interestText: '3.5% p.m.',
    available: true,
    unavailableReason: null,
  },
  {
    code: 'CC_INFINITE_METAL',
    name: 'Infinite Metal Card',
    kind: 'CREDIT',
    joiningFeePaise: 1_000_000,
    interestText: '3.5% p.m.',
    available: false,
    unavailableReason: 'Invite only — not available in the sandbox',
  },
] as const;

/** Joining fee, charged once at issue (ADR-0020 §1). */
export const JOINING_FEE_PAISE = 250_000n;

export const DEMO_MERCHANTS = [
  { name: 'Sandbox Grocers', channel: 'POS', international: false },
  { name: 'Demo Electronics', channel: 'ONLINE', international: false },
  { name: 'Test Café', channel: 'CONTACTLESS', international: false },
  { name: 'Sample Fuel Station', channel: 'POS', international: false },
  { name: 'Overseas Web Store', channel: 'ONLINE', international: true },
  { name: 'NEXUS ATM', channel: 'ATM', international: false },
] as const;

/** Expiry = issue month + 5 years (ADR-0019 §2). */
export const CARD_VALIDITY_YEARS = 5;
