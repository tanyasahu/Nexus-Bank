import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, renderScreen } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());

async function fillPayee(value = 'meera.iyer@nxbk') {
  const input = await screen.findByTestId('pay-payee');
  fireEvent.changeText(input, value);
  fireEvent(input, 'blur');
}

describe('PayScreen (artboard 3)', () => {
  it('shows the form with the limits line, account and sandbox hint', async () => {
    await renderScreen('Pay');
    expect(await screen.findByText('UPI limit ₹1,00,000 per day · ₹2,846 used today')).toBeTruthy();
    expect(screen.getByText('Pay with UPI')).toBeTruthy();
    expect(screen.getByText('UPI ID or mobile number')).toBeTruthy();
    expect(screen.getByText('Pay from')).toBeTruthy();
    expect(screen.getByText('Savings •• 4821')).toBeTruthy();
    expect(screen.getByText('aarav.kapoor@nxbk · ₹8,62,415')).toBeTruthy();
    expect(screen.getByText('Sandbox: amounts ending .11 stay pending then succeed, .12 are reversed, .13 are declined. No real money moves.')).toBeTruthy();
    expect(screen.getByTestId('pay-proceed')).toBeDisabled();
    expect(api.limits).toHaveBeenCalledWith('acc-sav');
  });

  it('resolves the payee on blur and shows the verified name', async () => {
    await renderScreen('Pay');
    await fillPayee();
    expect(await screen.findByTestId('payee-verified')).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
    expect(screen.getByText('Paying Meera Iyer')).toBeTruthy();
    expect(api.resolve).toHaveBeenCalledWith('meera.iyer@nxbk');
  });

  it('resolves as the customer types (debounced)', async () => {
    await renderScreen('Pay');
    fireEvent.changeText(await screen.findByTestId('pay-payee'), '9876543210');
    await waitFor(() => expect(api.resolve).toHaveBeenCalledWith('9876543210'));
  });

  it('labels merchants and warns about flagged payees', async () => {
    api.resolve.mockResolvedValueOnce({ handle: 'sharmaprinters@nxbk', name: 'SHARMA PRINTERS AND STATIONERS', verified: true, merchant: { category: 'Shopping' }, flagged: true });
    await renderScreen('Pay');
    await fillPayee('sharmaprinters@nxbk');
    expect(await screen.findByText('Paying SHARMA PRINTERS AND STATIONERS · Merchant')).toBeTruthy();
    expect(screen.getByTestId('payee-flagged')).toBeTruthy();
  });

  it('shows the backend message for an unknown mobile number', async () => {
    api.resolve.mockRejectedValueOnce(new ApiError(422, 'UPI_MOBILE_NOT_LINKED', 'No UPI ID is linked to this number.'));
    await renderScreen('Pay');
    await fillPayee('9000000000');
    expect(await screen.findByText('No UPI ID is linked to this number.')).toBeTruthy();
    expect(screen.queryByTestId('payee-verified')).toBeNull();
  });

  it('creates the payment with an Idempotency-Key and opens the PIN screen', async () => {
    await renderScreen('Pay');
    await fillPayee();
    await screen.findByTestId('payee-verified');
    fireEvent.changeText(screen.getByTestId('pay-amount'), '2,500');
    fireEvent.changeText(screen.getByTestId('pay-note'), 'Rent share');
    fireEvent.press(screen.getByTestId('pay-proceed'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Pin'));
    expect(api.createPayment).toHaveBeenCalledWith(
      { fromAccountId: 'acc-sav', payee: 'meera.iyer@nxbk', amountPaise: 250000, note: 'Rent share', source: 'MANUAL' },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(currentRoute()?.params).toMatchObject({ paymentId: 'pay-1', amountPaise: 250000, fromLabel: 'Savings •• 4821', payerHandle: 'aarav.kapoor@nxbk' });
  });

  it('reuses the key when the same payment is retried, and uses a new one when details change', async () => {
    api.createPayment.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'We couldn’t reach NEXUS BANK. Check your connection and try again.'));
    api.createPayment.mockRejectedValueOnce(new ApiError(422, 'INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.'));
    await renderScreen('Pay');
    await fillPayee();
    await screen.findByTestId('payee-verified');
    fireEvent.changeText(screen.getByTestId('pay-amount'), '100');
    fireEvent.press(screen.getByTestId('pay-proceed'));
    expect(await screen.findByText('We couldn’t reach NEXUS BANK. Check your connection and try again.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('pay-proceed'));
    expect(await screen.findByText('Not enough money in this account for this payment.')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('pay-amount'), '50');
    fireEvent.press(screen.getByTestId('pay-proceed'));
    await waitFor(() => expect(api.createPayment).toHaveBeenCalledTimes(3));
    const keys = api.createPayment.mock.calls.map((c) => c[1]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('asks for a UPI PIN when the chosen account has none', async () => {
    await renderScreen('Pay');
    fireEvent.press(await screen.findByLabelText('Pay from Savings •• 4821'));
    fireEvent.press(screen.getByLabelText('Pay from Current •• 7730'));
    expect(await screen.findByText('Set a UPI PIN for this account first.')).toBeTruthy();
    fireEvent.press(screen.getByText('Set UPI PIN'));
    expect(currentRoute()?.name).toBe('SetPin');
    expect(currentRoute()?.params).toEqual({ accountId: 'acc-cur' });
  });

  it('rejects an invalid amount', async () => {
    await renderScreen('Pay');
    fireEvent.changeText(await screen.findByTestId('pay-amount'), '1.234');
    expect(screen.getByText('Enter an amount greater than zero.')).toBeTruthy();
  });

  it('fills from a QR: fixed amount is not editable and source is QR', async () => {
    await renderScreen('Pay', { payee: 'chaico@nxbk', amountPaise: 34011, note: 'Tea', source: 'QR', fixedAmount: true });
    await screen.findByTestId('payee-verified');
    expect(screen.getByTestId('pay-amount').props.value).toBe('340.11');
    expect(screen.getByTestId('pay-amount').props.editable).toBe(false);
    fireEvent.press(screen.getByTestId('pay-proceed'));
    await waitFor(() => expect(api.createPayment).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 34011, note: 'Tea', source: 'QR' }), expect.any(String)));
  });

  it('offers recent payees as chips', async () => {
    api.payments.mockResolvedValue({ items: [fx.receipt({ payeeName: 'Priya Sharma', payeeHandle: 'priya.sharma@nxbk' })], total: 1, page: 1, pageSize: 20 });
    await renderScreen('Pay');
    fireEvent.press(await screen.findByLabelText('Pay Priya Sharma'));
    expect(screen.getByText('Priya')).toBeTruthy();
    expect(screen.getByTestId('pay-payee').props.value).toBe('priya.sharma@nxbk');
  });
});

describe('PayScreen refreshes on focus', () => {
  it('refetches PIN status and handles when focus returns (e.g. after Set UPI PIN)', async () => {
    const { navRef } = require('../../test-utils/render');
    const { act } = require('@testing-library/react-native');
    await renderScreen('Pay');
    await screen.findByText('Pay with UPI');
    const before = api.pinStatus.mock.calls.length;
    const handlesBefore = api.handles.mock.calls.length;
    await act(async () => navRef.navigate('SetPin', { accountId: 'acc-sav' }));
    await act(async () => navRef.goBack());
    await waitFor(() => expect(api.pinStatus.mock.calls.length).toBeGreaterThan(before));
    expect(api.handles.mock.calls.length).toBeGreaterThan(handlesBefore);
  });
});
