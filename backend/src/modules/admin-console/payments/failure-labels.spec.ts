import { failureLabel } from './failure-labels';

describe('payment failure labels (TD §5.4)', () => {
  it.each([
    ['INSUFFICIENT_FUNDS', 'Insufficient balance'],
    ['LIMIT_DAILY_EXCEEDED', 'Limit exceeded'],
    ['LIMIT_IMPS_MAX', 'Limit exceeded'],
    ['LIMIT_RTGS_MIN', 'Limit exceeded'],
    ['LIMIT_NEW_BENEFICIARY', 'Limit exceeded'],
    ['AUTH_FAILED', 'Wrong OTP (3 attempts)'],
    ['ACCOUNT_RESTRICTED', 'Account restricted'],
    ['DEBIT_FROZEN', 'Account restricted'],
    ['ACCOUNT_FROZEN', 'Account restricted'],
    ['ACCOUNT_CLOSED', 'Account closed'],
    ['INVALID_UPI_ID', 'Invalid UPI ID'],
    ['SOME_OTHER_CODE', 'Some other code'],
  ])('%s -> %s', (code, label) => expect(failureLabel(code)).toBe(label));
  it('null code has no label', () => expect(failureLabel(null)).toBeNull());
});
