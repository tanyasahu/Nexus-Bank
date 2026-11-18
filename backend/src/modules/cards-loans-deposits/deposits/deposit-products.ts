import type { DepositProduct, InterestPayout } from '@prisma/client';
import { FD_SLABS, RD_SLABS, TAX_SAVER_RATE_BPS } from './deposit-math';

/** Seeded deposit constants (TD §8; ADR-0024 §1–§3). Texts verbatim from the UI reference. */
export const FD_MIN_PAISE = 1_000_000n; // ₹10,000
export const TAX_SAVER_FY_CAP_PAISE = 15_000_000n; // ₹1,50,000 per FY
export const TAX_SAVER_MONTHS = 60;
export const RD_MIN_PAISE = 50_000n; // ₹500
export const RD_MAX_PAISE = 10_000_000n; // ₹1,00,000
export const RD_STEP_PAISE = 10_000n; // ₹100
export const RD_MIN_MONTHS = 6;
export const RD_MAX_MONTHS = 120;
export const FD_MAX_MONTHS = 120;
export const QUARTERLY_MIN_MONTHS = 6;

export const PRODUCT_NAMES: Record<DepositProduct, string> = {
  REGULAR_FD: 'Regular FD',
  TAX_SAVER_FD: 'Tax Saver FD',
  RECURRING: 'Recurring Deposit',
};

export interface DepositProductInfo {
  code: DepositProduct | 'SWEEP_FD';
  name: string;
  payoutOptions: InterestPayout[];
  minAmountPaise: number;
  maxAmountPaise: number | null;
  tenureText: string;
  rateText: string;
  prematureAllowed: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export const DEPOSIT_PRODUCTS: DepositProductInfo[] = [
  { code: 'REGULAR_FD', name: 'Regular FD', payoutOptions: ['CUMULATIVE', 'QUARTERLY'], minAmountPaise: 1_000_000, maxAmountPaise: null, tenureText: '7 d–10 yr', rateText: '6.25–7.25%', prematureAllowed: true, available: true, unavailableReason: null },
  { code: 'TAX_SAVER_FD', name: 'Tax Saver FD', payoutOptions: ['CUMULATIVE', 'QUARTERLY'], minAmountPaise: 1_000_000, maxAmountPaise: 15_000_000, tenureText: '5 yr lock-in', rateText: '7.00%', prematureAllowed: false, available: true, unavailableReason: null },
  { code: 'RECURRING', name: 'Recurring Deposit', payoutOptions: ['CUMULATIVE'], minAmountPaise: 50_000, maxAmountPaise: 10_000_000, tenureText: '6–120 months', rateText: '6.75–7.25%', prematureAllowed: true, available: true, unavailableReason: null },
  // ADR-0024 §1: excluded from Phase 1 (needs a reverse sweep inside every Module 02 money path).
  { code: 'SWEEP_FD', name: 'Sweep FD', payoutOptions: [], minAmountPaise: 0, maxAmountPaise: null, tenureText: '12 months', rateText: '6.80%', prematureAllowed: false, available: false, unavailableReason: 'Not available in this sandbox' },
];

export const DEPOSIT_RATES = [
  ...FD_SLABS.map((s) => ({ product: 'REGULAR_FD' as const, ...s })),
  { product: 'TAX_SAVER_FD' as const, fromMonths: TAX_SAVER_MONTHS, toMonths: TAX_SAVER_MONTHS, rateBps: TAX_SAVER_RATE_BPS },
  ...RD_SLABS.map((s) => ({ product: 'RECURRING' as const, ...s })),
];
