/**
 * Pure loan arithmetic (cards-loans-deposits TD §7; ADR-0023). Integer paise
 * and exact BigInt rationals only — no floating point anywhere.
 */
import { LOAN_PRODUCTS, LoanProductCode } from './loan-products';

const B = 120_000n; // 12 months × 10000 bps: r = bps / 120000

/** ceil(a / b) for a ≥ 0, b > 0. */
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
/** roundHalfUp(a / b) for a ≥ 0, b > 0. */
export const roundHalfUp = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);

/** A date-only value: 00:00 UTC of the given calendar date (TD §1). */
export const dateOnly = (ymd: string) => new Date(`${ymd.slice(0, 10)}T00:00:00.000Z`);
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000);

/**
 * EMI = P·r·(1+r)^n / ((1+r)^n − 1), r = bps/120000, computed exactly and
 * rounded UP to the next whole rupee (ADR-0023 §5).
 *   = P × bps × A^n / (120000 × (A^n − 120000^n)),  A = 120000 + bps
 */
export function emiPaise(principalPaise: bigint, rateBps: number, tenureMonths: number): bigint {
  const n = BigInt(tenureMonths);
  if (rateBps === 0) return ceilDiv(principalPaise, n * 100n) * 100n;
  const bps = BigInt(rateBps);
  const An = (B + bps) ** n;
  const num = principalPaise * bps * An;
  const den = B * (An - B ** n);
  return ceilDiv(num, den * 100n) * 100n;
}

export interface AmortRow {
  seq: number;
  emiPaise: bigint;
  principalPaise: bigint;
  interestPaise: bigint;
  openingPrincipalPaise: bigint;
  closingPrincipalPaise: bigint;
}

/**
 * The stored schedule (TD §7). interest_k = roundHalfUp(open_k × bps / 120000);
 * principal_k = emi − interest_k; the last row pays off open_n exactly.
 */
export function amortise(principalPaise: bigint, rateBps: number, tenureMonths: number): AmortRow[] {
  const emi = emiPaise(principalPaise, rateBps, tenureMonths);
  const rows: AmortRow[] = [];
  let open = principalPaise;
  for (let k = 1; k <= tenureMonths; k++) {
    const interest = roundHalfUp(open * BigInt(rateBps), B);
    const last = k === tenureMonths;
    // A row that would overshoot (possible only on degenerate inputs) is also settled exactly.
    const principal = last || emi - interest > open ? open : emi - interest;
    rows.push({
      seq: k,
      emiPaise: principal + interest,
      principalPaise: principal,
      interestPaise: interest,
      openingPrincipalPaise: open,
      closingPrincipalPaise: open - principal,
    });
    open -= principal;
  }
  return rows;
}

/**
 * Due dates (ADR-0023 §6): seq k is due on disbursedOn + k months, on day
 * emiDay = min(day(disbursedOn), 28).
 */
export function dueDates(disbursedOn: Date, tenureMonths: number): { emiDay: number; dates: Date[] } {
  const emiDay = Math.min(disbursedOn.getUTCDate(), 28);
  const dates: Date[] = [];
  for (let k = 1; k <= tenureMonths; k++) {
    dates.push(new Date(Date.UTC(disbursedOn.getUTCFullYear(), disbursedOn.getUTCMonth() + k, emiDay)));
  }
  return { emiDay, dates };
}

/** Score spread (ADR-0023 §2). */
export function spreadBps(score: number): number {
  if (score >= 800) return 0;
  if (score >= 750) return 50;
  if (score >= 700) return 125;
  return 200;
}

export const offeredRateBps = (code: LoanProductCode, score: number) => LOAN_PRODUCTS[code].rateFromBps + spreadBps(score);

/** Pre-approved personal loan offer (ADR-0023 §3); null = no offer. */
export function preApprovedOffer(score: number): { maxAmountPaise: bigint; rateBps: number } | null {
  if (score >= 750) return { maxAmountPaise: 120_000_000n, rateBps: 1049 };
  if (score >= 700) return { maxAmountPaise: 50_000_000n, rateBps: 1174 };
  return null;
}

/** Processing fee, half-up to the paisa (ADR-0023 §1). */
export function processingFeePaise(code: LoanProductCode, principalPaise: bigint): bigint {
  const f = LOAN_PRODUCTS[code].processingFee;
  if (f.kind === 'PERCENT') return roundHalfUp(principalPaise * BigInt(f.bps!), 10_000n);
  if (f.kind === 'FLAT') return f.amountPaise!;
  return 0n;
}

export interface EligibilityInput {
  productCode: LoanProductCode;
  monthlyIncomePaise: bigint;
  existingEmiPaise: bigint;
  tenureMonths: number;
  rateBps: number;
}

/**
 * TD §7 eligibility. maxEmi = max(0, 50% × income − existing EMIs) (50% is
 * floored to the paisa). maxAmount starts at floorToRupee(annuity value of
 * maxEmi), capped at the product max, then steps down ₹1 until the ceil-rupee
 * EMI fits maxEmi. Below the product minimum → 0.
 */
export function eligibility(i: EligibilityInput) {
  const product = LOAN_PRODUCTS[i.productCode];
  const half = i.monthlyIncomePaise / 2n;
  const maxEmi = half > i.existingEmiPaise ? half - i.existingEmiPaise : 0n;
  const n = BigInt(i.tenureMonths);
  const bps = BigInt(i.rateBps);
  let amount: bigint;
  if (i.rateBps === 0) amount = maxEmi * n;
  else {
    const An = (B + bps) ** n;
    amount = (maxEmi * B * (An - B ** n)) / (bps * An);
  }
  amount = (amount / 100n) * 100n;
  if (amount > product.maxAmountPaise) amount = product.maxAmountPaise;
  while (amount > 0n && emiPaise(amount, i.rateBps, i.tenureMonths) > maxEmi) amount -= 100n;
  if (amount < product.minAmountPaise) amount = 0n;
  return { maxEmiPaise: maxEmi, maxEligibleAmountPaise: amount, productMaxAmountPaise: product.maxAmountPaise };
}

export interface QuoteInstalment {
  seq: number;
  dueDate: Date;
  interestPaise: bigint;
  status: 'SCHEDULED' | 'OVERDUE' | 'PAID' | 'CANCELLED';
}

/**
 * [B6] Foreclosure amount (TD §7; ADR-0023 §8):
 *   outstanding + Σ interest of SCHEDULED/OVERDUE instalments due ≤ today
 *   + roundHalfUp(outstanding × bps × days / (10000 × 365)),
 *   days = today − (latest dueDate ≤ today of any instalment, else disbursedOn).
 */
export function foreclosureQuote(
  loan: { outstandingPrincipalPaise: bigint; rateBps: number; disbursedOn: Date },
  instalments: QuoteInstalment[],
  today: Date,
) {
  let anchor = loan.disbursedOn;
  let dueUnpaid = 0n;
  for (const i of instalments) {
    if (i.dueDate.getTime() > today.getTime()) continue;
    if (i.dueDate.getTime() > anchor.getTime()) anchor = i.dueDate;
    if (i.status === 'SCHEDULED' || i.status === 'OVERDUE') dueUnpaid += i.interestPaise;
  }
  const days = Math.max(0, daysBetween(anchor, today));
  const broken = roundHalfUp(loan.outstandingPrincipalPaise * BigInt(loan.rateBps) * BigInt(days), 10_000n * 365n);
  return {
    outstandingPrincipalPaise: loan.outstandingPrincipalPaise,
    dueUnpaidInterestPaise: dueUnpaid,
    brokenPeriodDays: days,
    brokenPeriodInterestPaise: broken,
    totalPaise: loan.outstandingPrincipalPaise + dueUnpaid + broken,
  };
}
