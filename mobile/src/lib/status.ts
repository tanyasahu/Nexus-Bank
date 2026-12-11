import { colors } from '../theme/tokens';
import { formatRupees } from './money';

/** Payment statuses after which nothing changes (TD §4). */
const FINAL = new Set(['SUCCESS', 'FAILED', 'REVERSED', 'CANCELLED', 'EXPIRED']);

export const isFinalPaymentStatus = (status: string) => FINAL.has(status);

export type ResultKind = 'success' | 'pending' | 'failed' | 'reversed';

/** Which result screen a receipt shows. */
export function resultKind(status: string): ResultKind {
  switch (status) {
    case 'SUCCESS':
      return 'success';
    case 'REVERSED':
      return 'reversed';
    case 'PROCESSING':
    case 'AWAITING_PIN':
      return 'pending';
    default:
      return 'failed';
  }
}

export interface HistoryStatus {
  label: string;
  color: string;
  /** Amount struck through (money came back). */
  strike: boolean;
  /** Amount in grey (not debited / returned). */
  muted: boolean;
}

/** Status line wording and colour, from the "UPI history" artboard. */
export function historyStatus(status: string): HistoryStatus {
  switch (status) {
    case 'SUCCESS':
      return { label: 'Success', color: colors.textSecondary, strike: false, muted: false };
    case 'PROCESSING':
    case 'AWAITING_PIN':
      return { label: 'Pending', color: colors.pending, strike: false, muted: false };
    case 'REVERSED':
      return { label: 'Reversed, money returned', color: colors.textStrong, strike: true, muted: true };
    case 'CANCELLED':
      return { label: 'Cancelled, not debited', color: colors.textSecondary, strike: false, muted: true };
    case 'EXPIRED':
      return { label: 'Expired, not debited', color: colors.textSecondary, strike: false, muted: true };
    default:
      return { label: 'Failed, not debited', color: colors.error, strike: false, muted: true };
  }
}

const COLLECT_LABEL: Record<string, string> = {
  PENDING: 'Pending',
  APPROVED: 'Paid',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

export const collectStatusLabel = (status: string) => COLLECT_LABEL[status] ?? status;

interface CounterpartyFields {
  counterpartyName?: string | null;
  counterpartyHandle?: string | null;
  payeeName?: string | null;
  payeeHandle?: string | null;
  direction?: 'SENT' | 'RECEIVED';
  status: string;
  amountPaise: number;
}

export const cpName = (p: CounterpartyFields) => p.counterpartyName || p.payeeName || p.counterpartyHandle || p.payeeHandle || '';
export const cpHandle = (p: CounterpartyFields) => p.counterpartyHandle || p.payeeHandle || '';

/** Amount text and colour: sign follows direction; unsettled rows are plain, muted or struck. */
export function amountView(p: CounterpartyFields): { text: string; color: string; strike: boolean } {
  const h = historyStatus(p.status);
  const settled = p.status === 'SUCCESS' || p.status === 'PROCESSING';
  const received = p.direction === 'RECEIVED';
  const text = settled ? formatRupees(p.amountPaise, { sign: received ? '+' : '-' }) : formatRupees(p.amountPaise);
  const color = h.muted ? colors.textMuted : received && p.status === 'SUCCESS' ? colors.success : colors.text;
  return { text, color, strike: h.strike };
}
