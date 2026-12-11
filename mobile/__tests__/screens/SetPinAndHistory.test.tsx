import { StyleSheet } from 'react-native';
import { colors } from '../../src/theme/tokens';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { navRef, renderApp, renderScreen } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());

describe('SetPinScreen (artboard 10)', () => {
  async function cardStep(accountId?: string) {
    await renderScreen('SetPin', accountId ? { accountId } : undefined);
    await screen.findByText('Send OTP');
  }

  it('shows the debit-card step with the design copy', async () => {
    await cardStep('acc-cur');
    expect(screen.getByText('Debit card')).toBeTruthy();
    expect(screen.getByText('OTP')).toBeTruthy();
    expect(screen.getByText('New PIN')).toBeTruthy();
    expect(screen.getByText('Current •• 7730')).toBeTruthy();
    expect(screen.getByText('UPI PIN not set yet')).toBeTruthy();
    expect(screen.getByText("Enter the details of the debit card linked to this account. We use them only to confirm it's you.")).toBeTruthy();
    expect(screen.getByText('Last 4 digits of debit card')).toBeTruthy();
    expect(screen.getByText('Expiry (MM/YY)')).toBeTruthy();
    expect(screen.getByText('For 24 hours after setting a new UPI PIN, you can send up to ₹5,000 by UPI from this account. This keeps you safe if someone else changed it.')).toBeTruthy();
  });

  it('card → OTP (sandbox code shown) → PIN twice → set', async () => {
    await cardStep('acc-sav');
    fireEvent.changeText(screen.getByTestId('pin-last4'), '3318');
    fireEvent.changeText(screen.getByTestId('pin-expiry'), '08/29');
    fireEvent.press(screen.getByTestId('pin-send-otp'));
    expect(await screen.findByTestId('sandbox-code')).toHaveTextContent('Sandbox code: 482913');
    expect(api.pinStart).toHaveBeenCalledWith({ accountId: 'acc-sav', cardLast4: '3318', expiryMonth: 8, expiryYear: 29 });
    fireEvent.changeText(screen.getByTestId('pin-otp'), '482913');
    fireEvent.press(screen.getByTestId('pin-otp-continue'));
    fireEvent.changeText(screen.getByTestId('pin-new'), '482915');
    fireEvent.changeText(screen.getByTestId('pin-confirm'), '482915');
    fireEvent.press(screen.getByTestId('pin-submit'));
    expect(await screen.findByTestId('pin-done')).toBeTruthy();
    expect(api.pinSet).toHaveBeenCalledWith({ challengeId: 'acc-sav.chal', otp: '482913', pin: '482915' });
  });

  async function toPinStep() {
    await cardStep('acc-sav');
    fireEvent.changeText(screen.getByTestId('pin-last4'), '3318');
    fireEvent.changeText(screen.getByTestId('pin-expiry'), '0829');
    fireEvent.press(screen.getByTestId('pin-send-otp'));
    fireEvent.changeText(await screen.findByTestId('pin-otp'), '482913');
    fireEvent.press(screen.getByTestId('pin-otp-continue'));
  }

  it('refuses a weak PIN before sending it', async () => {
    await toPinStep();
    fireEvent.changeText(screen.getByTestId('pin-new'), '123456');
    fireEvent.changeText(screen.getByTestId('pin-confirm'), '123456');
    fireEvent.press(screen.getByTestId('pin-submit'));
    expect(await screen.findByText('Choose a PIN that isn’t all the same digit or a straight sequence.')).toBeTruthy();
    expect(api.pinSet).not.toHaveBeenCalled();
  });

  it('refuses PINs that do not match', async () => {
    await toPinStep();
    fireEvent.changeText(screen.getByTestId('pin-new'), '482915');
    fireEvent.changeText(screen.getByTestId('pin-confirm'), '482916');
    fireEvent.press(screen.getByTestId('pin-submit'));
    expect(await screen.findByText('The two PINs don’t match.')).toBeTruthy();
  });

  it('a wrong OTP goes back to the OTP step with the backend message', async () => {
    api.pinSet.mockRejectedValueOnce(new ApiError(422, 'OTP_INVALID', 'That code isn’t right. 2 attempt(s) left.', { attemptsLeft: 2 }));
    await toPinStep();
    fireEvent.changeText(screen.getByTestId('pin-new'), '482915');
    fireEvent.changeText(screen.getByTestId('pin-confirm'), '482915');
    fireEvent.press(screen.getByTestId('pin-submit'));
    expect(await screen.findByText('That code isn’t right. 2 attempt(s) left.')).toBeTruthy();
    expect(screen.getByTestId('pin-otp')).toBeTruthy();
  });

  it('wrong card details show the generic message', async () => {
    api.pinStart.mockRejectedValueOnce(new ApiError(422, 'UPI_CARD_MISMATCH', 'These details don’t match an active debit card on this account.'));
    await cardStep();
    fireEvent.changeText(screen.getByTestId('pin-last4'), '0000');
    fireEvent.changeText(screen.getByTestId('pin-expiry'), '01/30');
    fireEvent.press(screen.getByTestId('pin-send-otp'));
    expect(await screen.findByText('These details don’t match an active debit card on this account.')).toBeTruthy();
  });
});

describe('HistoryScreen (artboard 11)', () => {
  const now = Date.now();
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();
  beforeEach(() => {
    api.payments.mockResolvedValue({
      items: [
        fx.receipt({ paymentId: 'h1', payeeName: 'Meera Iyer', createdAt: at(0), completedAt: at(0) }),
        fx.receipt({ paymentId: 'h2', payeeName: 'Chai Co.', status: 'PROCESSING', amountPaise: 34011, createdAt: at(0), completedAt: null }),
        fx.receipt({ paymentId: 'h3', payeeName: 'CityRail', status: 'REVERSED', amountPaise: 12012, createdAt: at(86_400_000), completedAt: at(86_400_000) }),
        fx.receipt({ paymentId: 'h4', payeeName: 'Wellness Pharmacy', status: 'FAILED', amountPaise: 86013, createdAt: at(86_400_000), completedAt: at(86_400_000) }),
        fx.receipt({ paymentId: 'h5', direction: 'RECEIVED', counterpartyName: 'Priya Sharma', counterpartyHandle: 'priya.sharma@nxbk', payeeName: 'Aarav Kapoor', payeeHandle: 'aarav.kapoor@nxbk', payerHandle: 'priya.sharma@nxbk', amountPaise: 5000, createdAt: at(0), completedAt: at(0) }),
        fx.receipt({ paymentId: 'h6', status: 'CANCELLED', payeeName: 'Chai Co.', amountPaise: 9000, createdAt: at(86_400_000), completedAt: null }),
      ],
      total: 6,
      page: 1,
      pageSize: 20,
    });
  });

  it('groups by day and shows each status with the design wording', async () => {
    renderApp();
    await screen.findAllByText('Aarav Kapoor');
    await act(async () => navRef.navigate('Tabs', { screen: 'History' }));
    expect(await screen.findByText('UPI history')).toBeTruthy();
    expect(screen.getByText('All')).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.getAllByText('Today').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Yesterday').length).toBeGreaterThan(0);
    const row = (id: string) => within(screen.getByTestId(`history-${id}`));
    expect(row('h1').getByText(/· Success$/)).toBeTruthy();
    expect(row('h1').getByText('−₹2,500')).toBeTruthy();
    expect(row('h2').getByText(/· Pending$/)).toBeTruthy();
    expect(row('h2').getByText('−₹340.11')).toBeTruthy();
    expect(row('h3').getByText(/· Reversed, money returned$/)).toBeTruthy();
    expect(row('h3').getByText('₹120.12')).toBeTruthy();
    expect(row('h4').getByText(/· Failed, not debited$/)).toBeTruthy();
    expect(row('h4').getByText('₹860.13')).toBeTruthy();
    await waitFor(() => expect(api.payments).toHaveBeenCalledWith(1, 20));
  });

  it('direction drives sign, colour, counterparty and status', async () => {
    renderApp();
    await screen.findAllByText('Aarav Kapoor');
    await act(async () => navRef.navigate('Tabs', { screen: 'History' }));
    await screen.findByText('UPI history');
    const row = (id: string) => within(screen.getByTestId(`history-${id}`));
    const style = (el: any) => StyleSheet.flatten(el.props.style);
    expect(row('h5').getByText('Priya Sharma')).toBeTruthy();
    expect(row('h5').queryByText('Aarav Kapoor')).toBeNull();
    expect(style(row('h5').getByText('+₹50')).color).toBe('#12805C');
    expect(style(row('h1').getByText('−₹2,500')).color).not.toBe('#12805C');
    expect(row('h6').getByText(/· Cancelled/)).toBeTruthy();
    expect(style(row('h6').getByText('₹90')).color).toBe(colors.textMuted);
    expect(style(row('h3').getByText('₹120.12')).textDecorationLine).toBe('line-through');
  });

  it('the Received and Sent chips filter by direction', async () => {
    renderApp();
    await screen.findAllByText('Aarav Kapoor');
    await act(async () => navRef.navigate('Tabs', { screen: 'History' }));
    await screen.findByText('UPI history');
    fireEvent.press(screen.getByText('Received'));
    expect(screen.getByTestId('history-h5')).toBeTruthy();
    expect(screen.queryByTestId('history-h1')).toBeNull();
    fireEvent.press(screen.getByText('Sent'));
    expect(screen.getByTestId('history-h1')).toBeTruthy();
    expect(screen.queryByTestId('history-h5')).toBeNull();
    fireEvent.press(screen.getByText('All'));
    expect(screen.getByTestId('history-h5')).toBeTruthy();
    expect(screen.getByTestId('history-h1')).toBeTruthy();
  });
});
