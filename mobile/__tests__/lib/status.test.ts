import { collectStatusLabel, historyStatus, isFinalPaymentStatus, resultKind } from '../../src/lib/status';
import { colors } from '../../src/theme/tokens';

describe('isFinalPaymentStatus', () => {
  it.each(['SUCCESS', 'FAILED', 'REVERSED', 'CANCELLED', 'EXPIRED'])('%s is final', (s) => {
    expect(isFinalPaymentStatus(s)).toBe(true);
  });
  it.each(['PROCESSING', 'AWAITING_PIN'])('%s is not final', (s) => {
    expect(isFinalPaymentStatus(s)).toBe(false);
  });
});

describe('resultKind', () => {
  it('maps receipt status to the result screen variant', () => {
    expect(resultKind('SUCCESS')).toBe('success');
    expect(resultKind('PROCESSING')).toBe('pending');
    expect(resultKind('FAILED')).toBe('failed');
    expect(resultKind('CANCELLED')).toBe('failed');
    expect(resultKind('EXPIRED')).toBe('failed');
    expect(resultKind('REVERSED')).toBe('reversed');
  });
});

describe('historyStatus (design: UPI history)', () => {
  it('uses the design wording and colours', () => {
    expect(historyStatus('SUCCESS')).toEqual({ label: 'Success', color: colors.textSecondary, strike: false, muted: false });
    expect(historyStatus('PROCESSING')).toEqual({ label: 'Pending', color: colors.pending, strike: false, muted: false });
    expect(historyStatus('REVERSED')).toEqual({ label: 'Reversed, money returned', color: colors.textStrong, strike: true, muted: true });
    expect(historyStatus('FAILED')).toEqual({ label: 'Failed, not debited', color: colors.error, strike: false, muted: true });
  });
  it('labels prompts that never completed', () => {
    expect(historyStatus('CANCELLED').label).toBe('Cancelled, not debited');
    expect(historyStatus('EXPIRED').label).toBe('Expired, not debited');
  });
});

describe('collectStatusLabel', () => {
  it('names each request status', () => {
    expect(collectStatusLabel('PENDING')).toBe('Pending');
    expect(collectStatusLabel('APPROVED')).toBe('Paid');
    expect(collectStatusLabel('DECLINED')).toBe('Declined');
    expect(collectStatusLabel('CANCELLED')).toBe('Cancelled');
    expect(collectStatusLabel('EXPIRED')).toBe('Expired');
  });
});
