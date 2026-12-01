/** TD §5.4 failure label table. The dashboard groups failures by this label. */
const LABELS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Insufficient balance',
  LIMIT_DAILY_EXCEEDED: 'Limit exceeded',
  LIMIT_IMPS_MAX: 'Limit exceeded',
  LIMIT_RTGS_MIN: 'Limit exceeded',
  LIMIT_NEW_BENEFICIARY: 'Limit exceeded',
  AUTH_FAILED: 'Wrong OTP (3 attempts)',
  ACCOUNT_RESTRICTED: 'Account restricted',
  DEBIT_FROZEN: 'Account restricted',
  ACCOUNT_FROZEN: 'Account restricted',
  ACCOUNT_CLOSED: 'Account closed',
  INVALID_UPI_ID: 'Invalid UPI ID',
};

export function failureLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  if (LABELS[code]) return LABELS[code];
  const s = code.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
