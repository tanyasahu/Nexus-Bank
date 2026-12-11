import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import type { PaymentContext } from '../../src/navigation/types';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, renderScreen } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());

const ctx = (over: Partial<PaymentContext> = {}): PaymentContext => ({
  paymentId: 'pay-1',
  payeeName: 'SHARMA PRINTERS AND STATIONERS',
  payeeHandle: 'sharmaprinters@nxbk',
  amountPaise: 185000,
  pinExpiresAt: "2099-01-01T00:00:00.000Z", // far-future server clock must not matter
  pinExpiresInSeconds: 272,
  fromAccountId: 'acc-sav',
  fromLabel: 'Savings •• 4821',
  payerHandle: 'aarav.kapoor@nxbk',
  merchant: true,
  ...over,
});

const enter = (pin: string) => {
  for (const d of pin) fireEvent.press(screen.getByLabelText(d));
};

describe('PinScreen (artboard 4)', () => {
  it('shows who is paid, the amount, the account and the expiry', async () => {
    await renderScreen('Pin', ctx());
    expect(screen.getByText('Paying')).toBeTruthy();
    expect(screen.getByText('SHARMA PRINTERS AND STATIONERS')).toBeTruthy();
    expect(screen.getByText('₹1,850.00')).toBeTruthy();
    expect(screen.getByText('From Savings •• 4821 · aarav.kapoor@nxbk')).toBeTruthy();
    expect(screen.getByText('Enter 6-digit UPI PIN')).toBeTruthy();
    expect(screen.getByText(/^Expires in [45]:\d\d · Never share your UPI PIN$/)).toBeTruthy();
    expect(screen.getByText('Cancel payment')).toBeTruthy();
  });

  it('fills dots as digits are typed and deletes', async () => {
    await renderScreen('Pin', ctx());
    enter('123');
    expect(screen.getByLabelText('3 of 6 digits entered')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Delete digit'));
    expect(screen.getByLabelText('2 of 6 digits entered')).toBeTruthy();
    expect(screen.getByLabelText('Pay')).toBeDisabled();
  });

  it('authorises with the PIN and shows the result', async () => {
    api.authorize.mockResolvedValueOnce(fx.receipt({ payeeName: 'SHARMA PRINTERS AND STATIONERS', amountPaise: 185000 }));
    await renderScreen('Pin', ctx());
    enter('482915');
    fireEvent.press(screen.getByLabelText('Pay'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Result'));
    expect(api.authorize).toHaveBeenCalledWith('pay-1', '482915', expect.any(String));
    expect(await screen.findByText('Payment successful')).toBeTruthy();
  });

  it('shows attempts left on a wrong PIN, clears the dots and uses a new key for the next try', async () => {
    api.authorize.mockRejectedValueOnce(new ApiError(422, 'UPI_PIN_INVALID', 'Incorrect UPI PIN. 2 attempt(s) left.', { attemptsLeft: 2 }));
    await renderScreen('Pin', ctx());
    enter('111111');
    fireEvent.press(screen.getByLabelText('Pay'));
    expect(await screen.findByText('Incorrect UPI PIN. 2 attempt(s) left.')).toBeTruthy();
    expect(screen.getByLabelText('0 of 6 digits entered')).toBeTruthy();
    enter('482915');
    fireEvent.press(screen.getByLabelText('Pay'));
    await waitFor(() => expect(api.authorize).toHaveBeenCalledTimes(2));
    expect(api.authorize.mock.calls[1][2]).not.toBe(api.authorize.mock.calls[0][2]);
  });

  it('keeps the same key when the network fails (retry of one attempt)', async () => {
    api.authorize.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'We couldn’t reach NEXUS BANK. Check your connection and try again.'));
    await renderScreen('Pin', ctx());
    enter('482915');
    fireEvent.press(screen.getByLabelText('Pay'));
    expect(await screen.findByTestId('pin-message')).toBeTruthy();
    enter('482915');
    fireEvent.press(screen.getByLabelText('Pay'));
    await waitFor(() => expect(api.authorize).toHaveBeenCalledTimes(2));
    expect(api.authorize.mock.calls[1][2]).toBe(api.authorize.mock.calls[0][2]);
  });

  it('cancels the payment and goes home', async () => {
    await renderScreen('Pin', ctx());
    fireEvent.press(screen.getByText('Cancel payment'));
    await waitFor(() => expect(api.cancelPayment).toHaveBeenCalledWith('pay-1'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Home'));
  });

  it('stops taking digits once the prompt has expired', async () => {
    await renderScreen('Pin', ctx({ pinExpiresInSeconds: 0 }));
    expect(screen.getByText('This payment timed out. Please start again.')).toBeTruthy();
    enter('1');
    expect(screen.getByLabelText('0 of 6 digits entered')).toBeTruthy();
  });

  it('an expired payment from the backend opens the result', async () => {
    api.authorize.mockRejectedValueOnce(new ApiError(422, 'UPI_PIN_EXPIRED', 'This payment timed out. Please start again.'));
    api.payment.mockResolvedValueOnce(fx.receipt({ status: 'EXPIRED' }));
    await renderScreen('Pin', ctx());
    enter('482915');
    fireEvent.press(screen.getByLabelText('Pay'));
    expect(await screen.findByText('Payment timed out')).toBeTruthy();
  });
});
