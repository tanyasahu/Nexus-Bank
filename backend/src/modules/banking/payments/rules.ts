import { BankingRuleError } from '../common/rule-error';

const rupees = (r: number) => BigInt(r) * 100n;

/** Every transfer limit and fee lives here and only here (ADR-0015). */
export const LIMITS = {
  dailyLimitPaise: rupees(10_00_000),
  impsMaxPaise: rupees(5_00_000),
  impsFeePaise: 590n,
  rtgsMinPaise: rupees(2_00_000),
  newBeneficiaryCapPaise: rupees(50_000),
  newBeneficiaryWindowMs: 24 * 60 * 60 * 1000,
  // Derived default — standard UPI per-payment cap (technical-design.md §5).
  upiMaxPaise: rupees(1_00_000),
} as const;

export type RuleMode = 'INTERNAL' | 'NEFT' | 'IMPS' | 'RTGS' | 'UPI' | 'BILLPAY';

export interface PaymentRuleInput {
  kind: 'TRANSFER' | 'UPI' | 'BILL';
  mode: RuleMode;
  amountPaise: bigint;
  availablePaise: bigint;
  usedTodayPaise: bigint;
  beneficiary: { kind: 'INTERNAL' | 'EXTERNAL'; createdAt: Date; usedSinceCreatedPaise: bigint } | null;
  now: Date;
}

const fmt = (paise: bigint) => `₹${(Number(paise) / 100).toLocaleString('en-IN')}`;

/** Throws BankingRuleError on the first broken rule; otherwise returns the fee. */
export function checkPaymentRules(input: PaymentRuleInput): { feePaise: bigint; totalPaise: bigint } {
  const { mode, amountPaise, beneficiary } = input;

  if (amountPaise <= 0n) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');

  if (input.kind === 'TRANSFER') {
    const internal = beneficiary?.kind === 'INTERNAL';
    if (internal !== (mode === 'INTERNAL') || ['UPI', 'BILLPAY'].includes(mode)) {
      throw new BankingRuleError('MODE_NOT_ALLOWED', 'This transfer mode is not available for this person.');
    }
  }

  if (mode === 'IMPS' && amountPaise > LIMITS.impsMaxPaise) {
    throw new BankingRuleError('LIMIT_IMPS_MAX', `IMPS allows up to ${fmt(LIMITS.impsMaxPaise)} per transfer.`);
  }
  if (mode === 'RTGS' && amountPaise < LIMITS.rtgsMinPaise) {
    throw new BankingRuleError('LIMIT_RTGS_MIN', `RTGS is for ${fmt(LIMITS.rtgsMinPaise)} and above.`);
  }
  if (input.kind === 'UPI' && amountPaise > LIMITS.upiMaxPaise) {
    throw new BankingRuleError('LIMIT_UPI_MAX', `UPI allows up to ${fmt(LIMITS.upiMaxPaise)} per payment.`);
  }

  if (input.usedTodayPaise + amountPaise > LIMITS.dailyLimitPaise) {
    const left = LIMITS.dailyLimitPaise - input.usedTodayPaise;
    throw new BankingRuleError(
      'LIMIT_DAILY_EXCEEDED',
      `This is over your daily limit. You can send up to ${fmt(left > 0n ? left : 0n)} more today.`,
    );
  }

  if (beneficiary && input.now.getTime() - beneficiary.createdAt.getTime() < LIMITS.newBeneficiaryWindowMs) {
    if (beneficiary.usedSinceCreatedPaise + amountPaise > LIMITS.newBeneficiaryCapPaise) {
      throw new BankingRuleError(
        'LIMIT_NEW_BENEFICIARY',
        `New payees can receive up to ${fmt(LIMITS.newBeneficiaryCapPaise)} in their first 24 hours.`,
      );
    }
  }

  const feePaise = mode === 'IMPS' ? LIMITS.impsFeePaise : 0n;
  const totalPaise = amountPaise + feePaise;
  if (totalPaise > input.availablePaise) {
    throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.');
  }
  return { feePaise, totalPaise };
}
