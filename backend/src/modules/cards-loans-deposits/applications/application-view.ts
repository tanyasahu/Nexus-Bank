import { Application } from '@prisma/client';
import { toNum } from '../../banking/common/money';
import { LOAN_PRODUCTS, LoanProductCode } from '../loans/loan-products';

/** ADR-0021 §7 standard text shown to a declined customer. */
export const DECLINED_MESSAGE = 'We couldn’t approve this application right now. You can apply again after 30 days.';

export const productName = (code: string) =>
  code === 'CC_SIGNATURE' ? 'Signature Credit Card' : (LOAN_PRODUCTS[code as LoanProductCode]?.name ?? code);

/**
 * TD §5.3 timeline: STANDARD → Submitted, Under review, Approved|Declined,
 * (Disbursed); PRE_APPROVED → Approved, Disbursed.
 */
export function timeline(a: Application) {
  const t: { status: string; at: string }[] = [];
  const push = (status: string, at: Date | null) => at && t.push({ status, at: at.toISOString() });
  if (a.channel === 'STANDARD') {
    push('SUBMITTED', a.submittedAt);
    push('UNDER_REVIEW', a.reviewStartedAt);
  }
  if (['APPROVED', 'DISBURSED'].includes(a.status)) push('APPROVED', a.decidedAt);
  if (a.status === 'DECLINED') push('DECLINED', a.decidedAt);
  if (a.status === 'DISBURSED') push('DISBURSED', a.disbursedAt);
  return t;
}

/** Customer view (TD §5.3). Never includes the recommendation, score inputs or admin note. */
export function toSummary(a: Application) {
  return {
    id: a.id,
    reference: a.reference,
    type: a.type,
    channel: a.channel,
    productCode: a.productCode,
    productName: productName(a.productCode),
    amountPaise: toNum(a.amountPaise),
    tenureMonths: a.tenureMonths,
    rateBps: a.rateBps,
    emiPaise: toNum(a.emiPaise),
    status: a.status,
    submittedAt: a.submittedAt.toISOString(),
    timeline: timeline(a),
    customerMessage: a.status === 'DECLINED' ? DECLINED_MESSAGE : null,
    loanId: a.loanId,
    cardId: a.cardId,
    approvedLimitPaise: toNum(a.approvedLimitPaise),
  };
}
