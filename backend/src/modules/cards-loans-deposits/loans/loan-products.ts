/**
 * Loan product reference data (ADR-0023 §1; TD §8 — texts verbatim from the
 * UI reference, do not reword).
 */
export type LoanProductCode = 'PL' | 'HL' | 'VL' | 'ED';
export const LOAN_PRODUCT_CODES: LoanProductCode[] = ['PL', 'HL', 'VL', 'ED'];

export interface LoanProductDef {
  code: LoanProductCode;
  name: string;
  tagline: string;
  rateFromBps: number;
  maxAmountPaise: bigint;
  minAmountPaise: bigint;
  minTenureMonths: number;
  maxTenureMonths: number;
  processingFee: { kind: 'PERCENT' | 'FLAT' | 'NIL'; bps: number | null; amountPaise: bigint | null };
  feeText: string;
  tenureText: string;
}

export const LOAN_PRODUCTS: Record<LoanProductCode, LoanProductDef> = {
  PL: {
    code: 'PL',
    name: 'Personal Loan',
    tagline: 'For weddings, travel, renovation or emergencies',
    rateFromBps: 1049,
    maxAmountPaise: 400_000_000n, // ₹40,00,000
    minAmountPaise: 5_000_000n, // ₹50,000
    minTenureMonths: 12,
    maxTenureMonths: 72,
    processingFee: { kind: 'PERCENT', bps: 100, amountPaise: null },
    feeText: 'Up to 1%',
    tenureText: '12–72 months',
  },
  HL: {
    code: 'HL',
    name: 'Home Loan',
    tagline: 'Buy, build or renovate. Balance transfer available',
    rateFromBps: 835,
    maxAmountPaise: 10_000_000_000n, // ₹10,00,00,000
    minAmountPaise: 50_000_000n, // ₹5,00,000
    minTenureMonths: 12,
    maxTenureMonths: 360,
    processingFee: { kind: 'PERCENT', bps: 35, amountPaise: null },
    feeText: '0.35%',
    tenureText: 'Up to 30 years',
  },
  VL: {
    code: 'VL',
    name: 'Vehicle Loan',
    tagline: 'New or used cars and two-wheelers, up to 100% on-road',
    rateFromBps: 890,
    maxAmountPaise: 1_000_000_000n, // ₹1,00,00,000
    minAmountPaise: 10_000_000n, // ₹1,00,000
    minTenureMonths: 12,
    maxTenureMonths: 84,
    processingFee: { kind: 'FLAT', bps: null, amountPaise: 499_900n },
    feeText: '₹4,999',
    tenureText: 'Up to 7 years',
  },
  ED: {
    code: 'ED',
    name: 'Education Loan',
    tagline: 'India and abroad. Moratorium during course + 1 year',
    rateFromBps: 925,
    maxAmountPaise: 1_500_000_000n, // ₹1,50,00,000
    minAmountPaise: 5_000_000n, // ₹50,000
    minTenureMonths: 12,
    maxTenureMonths: 180,
    processingFee: { kind: 'NIL', bps: null, amountPaise: null },
    feeText: 'Nil',
    tenureText: 'Up to 15 years',
  },
};

/** Pre-approved personal loan constants (ADR-0023 §3; TD §5.4). */
export const PRE_APPROVED = {
  minAmountPaise: 5_000_000n,
  minTenureMonths: 12,
  maxTenureMonths: 72,
  feeBps: 100,
  purpose: 'Pre-approved personal loan',
} as const;
