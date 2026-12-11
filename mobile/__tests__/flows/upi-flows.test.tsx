/**
 * Flow tests over the real navigator with a mocked API (TD §7 "Mobile"):
 * the screens, navigation and API calls together, as the customer uses them.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, navRef, renderApp } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());
afterEach(() => jest.useRealTimers());

async function signIn() {
  renderApp('signedOut');
  fireEvent.changeText(screen.getByTestId('login-id'), '9845012214');
  fireEvent.changeText(screen.getByTestId('login-password'), 'password1');
  fireEvent.press(screen.getByTestId('login-submit'));
  await screen.findByText('Pay via UPI');
}

async function payMeera(amount: string) {
  fireEvent.press(screen.getByText('Pay via UPI'));
  const payee = await screen.findByTestId('pay-payee');
  fireEvent.changeText(payee, 'meera.iyer@nxbk');
  fireEvent(payee, 'blur');
  await screen.findByTestId('payee-verified');
  fireEvent.changeText(screen.getByTestId('pay-amount'), amount);
  await waitFor(() => expect(screen.getByTestId('pay-proceed')).toBeEnabled());
  fireEvent.press(screen.getByTestId('pay-proceed'));
  await screen.findByText('Enter 6-digit UPI PIN');
}

const enterPin = (pin: string) => {
  for (const d of pin) fireEvent.press(screen.getByLabelText(d));
  fireEvent.press(screen.getByLabelText('Pay'));
};

describe('UPI flows (mocked API)', () => {
  it('login → home → pay → PIN → success (the PIN is never logged)', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => jest.spyOn(console, k));
    const after = fx.overview();
    after.accounts[0].balancePaise -= 250000;
    await signIn();
    api.overview.mockResolvedValue(after);
    await payMeera('2500');
    enterPin('482915');
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(await screen.findByText('Savings •• 4821 balance is now ₹8,59,915. Meera has been credited instantly.')).toBeTruthy();
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(api.createPayment).toHaveBeenCalledTimes(1);
    expect(api.authorize).toHaveBeenCalledTimes(1);
    const createKey = api.createPayment.mock.calls[0][1];
    const authKey = api.authorize.mock.calls[0][2];
    expect(createKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(authKey).toMatch(/^[0-9a-f-]{36}$/);
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Home'));
    for (const spy of logs) for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain('482915');
    logs.forEach((l) => l.mockRestore());
  });

  it('wrong PIN shows attempts left, then the lock gives a failed result', async () => {
    api.authorize
      .mockRejectedValueOnce(new ApiError(422, 'UPI_PIN_INVALID', 'Incorrect UPI PIN. 2 attempt(s) left.', { attemptsLeft: 2 }))
      .mockRejectedValueOnce(new ApiError(422, 'UPI_PIN_INVALID', 'Incorrect UPI PIN. 1 attempt(s) left.', { attemptsLeft: 1 }))
      .mockResolvedValueOnce(fx.receipt({ status: 'FAILED', failureCode: 'UPI_PIN_LOCKED', completedAt: null }));
    await signIn();
    await payMeera('100');
    enterPin('111111');
    expect(await screen.findByText('Incorrect UPI PIN. 2 attempt(s) left.')).toBeTruthy();
    enterPin('222222');
    expect(await screen.findByText('Incorrect UPI PIN. 1 attempt(s) left.')).toBeTruthy();
    enterPin('333333');
    expect(await screen.findByText('Payment failed')).toBeTruthy();
    expect(screen.getByText('Your UPI PIN is locked after 3 wrong attempts.')).toBeTruthy();
    expect(screen.getByText('No money was taken from Savings •• 4821.')).toBeTruthy();
    const keys = api.authorize.mock.calls.map((c) => c[2]);
    expect(new Set(keys).size).toBe(3);
  });

  it('pending → polls GET /upi/payments/:id → reversed', async () => {
    api.authorize.mockResolvedValueOnce(fx.receipt({ status: 'PROCESSING', amountPaise: 34012, completedAt: null }));
    api.payment
      .mockResolvedValueOnce(fx.receipt({ status: 'PROCESSING', amountPaise: 34012 }))
      .mockResolvedValueOnce(fx.receipt({ status: 'REVERSED', amountPaise: 34012 }));
    await signIn();
    await payMeera('340.12');
    jest.useFakeTimers();
    enterPin('482915');
    expect(await screen.findByText('Payment pending')).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByText('Payment reversed')).toBeTruthy();
    expect(api.payment).toHaveBeenCalledWith('pay-1');
    expect(api.payment).toHaveBeenCalledTimes(2);
  });

  it('collect request: approve → PIN → success', async () => {
    api.collect.mockImplementation(async (role: string) => (role === 'incoming' ? [fx.collect()] : []));
    api.authorize.mockResolvedValueOnce(fx.receipt({ paymentId: 'pay-c', payeeName: 'Priya Sharma', payeeHandle: 'priya.sharma@nxbk', amountPaise: 60000, source: 'COLLECT', note: 'Dinner split' }));
    await signIn();
    fireEvent.press(screen.getByText('Priya Sharma requested ₹600'));
    const card = within(await screen.findByTestId('request-req-1'));
    fireEvent.press(card.getByText('Pay ₹600'));
    fireEvent.press(card.getByLabelText('Pay from Savings •• 4821'));
    expect(await screen.findByText('Enter 6-digit UPI PIN')).toBeTruthy();
    expect(screen.getByText('Priya Sharma')).toBeTruthy();
    enterPin('482915');
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(screen.getByText('sent to Priya Sharma')).toBeTruthy();
    expect(api.approveCollect).toHaveBeenCalledWith('req-1', 'acc-sav', expect.any(String));
    expect(api.authorize).toHaveBeenCalledWith('pay-c', '482915', expect.any(String));
  });

  it('collect request: decline', async () => {
    let declined = false;
    api.collect.mockImplementation(async (role: string) => (role === 'incoming' ? [fx.collect({ status: declined ? 'DECLINED' : 'PENDING' })] : []));
    api.declineCollect.mockImplementation(async () => {
      declined = true;
      return fx.collect({ status: 'DECLINED' });
    });
    await signIn();
    await act(async () => navRef.navigate('Tabs', { screen: 'Requests' }));
    const card = within(await screen.findByTestId('request-req-1'));
    fireEvent.press(card.getByText('Decline'));
    await waitFor(() => expect(within(screen.getByTestId('request-req-1')).getByText('Declined')).toBeTruthy());
    expect(screen.getByText('To pay (0)')).toBeTruthy();
    expect(api.approveCollect).not.toHaveBeenCalled();
  });

  it('scan → pay with the QR amount → PIN → success', async () => {
    await signIn();
    fireEvent.press(screen.getByText('Scan QR'));
    await screen.findByTestId('camera');
    await act(async () => (globalThis as any).__camera.onScan('upi://pay?pa=meera.iyer@nxbk&pn=Meera%20Iyer&am=2500.00&cu=INR'));
    await screen.findByTestId('payee-verified');
    expect(screen.getByTestId('pay-amount').props.editable).toBe(false);
    fireEvent.press(screen.getByTestId('pay-proceed'));
    await screen.findByText('Enter 6-digit UPI PIN');
    enterPin('482915');
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(api.createPayment).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 250000, source: 'QR' }), expect.any(String));
  });
});
