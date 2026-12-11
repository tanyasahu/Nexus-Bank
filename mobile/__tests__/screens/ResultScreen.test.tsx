import { act, fireEvent, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import type { PaymentContext } from '../../src/navigation/types';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, renderScreen } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());
afterEach(() => jest.useRealTimers());

const context = (over: Partial<PaymentContext> = {}): PaymentContext => ({
  paymentId: 'pay-1',
  payeeName: 'Meera Iyer',
  payeeHandle: 'meera.iyer@nxbk',
  amountPaise: 250000,
  pinExpiresAt: null,
  fromAccountId: 'acc-sav',
  fromLabel: 'Savings •• 4821',
  payerHandle: 'aarav.kapoor@nxbk',
  merchant: false,
  ...over,
});

describe('ResultScreen', () => {
  it('success (artboard 5): receipt rows and new balance', async () => {
    const o = fx.overview();
    o.accounts[0].balancePaise = 85991500;
    api.overview.mockResolvedValue(o);
    await renderScreen('Result', { receipt: fx.receipt(), context: context() });
    expect(screen.getByText('Payment successful')).toBeTruthy();
    expect(screen.getByText('₹2,500.00')).toBeTruthy();
    expect(screen.getByText('sent to Meera Iyer')).toBeTruthy();
    expect(screen.getByText('meera.iyer@nxbk')).toBeTruthy();
    expect(screen.getByText('431612900420')).toBeTruthy();
    expect(screen.getByText('Rent share')).toBeTruthy();
    expect(screen.getByText('UPI reference')).toBeTruthy();
    expect(await screen.findByText('Savings •• 4821 balance is now ₹8,59,915. Meera has been credited instantly.')).toBeTruthy();
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
    fireEvent.press(screen.getByText('Share receipt'));
    expect(share.mock.calls[0][0]).toMatchObject({ message: expect.stringContaining('431612900420') });
    fireEvent.press(screen.getByText('Done'));
    expect(currentRoute()?.name).toBe('Home');
  });

  it('merchant success does not claim a NEXUS credit', async () => {
    await renderScreen('Result', { receipt: fx.receipt({ payeeName: 'BigBasket', payeeHandle: 'bigbasket@nxbk' }), context: context({ merchant: true }) });
    expect(await screen.findByText('Savings •• 4821 balance is now ₹8,62,415.')).toBeTruthy();
  });

  it('pending (artboard 6): polls every 3 s and turns into Reversed', async () => {
    jest.useFakeTimers();
    api.payment
      .mockResolvedValueOnce(fx.receipt({ status: 'PROCESSING', amountPaise: 34012 }))
      .mockResolvedValueOnce(fx.receipt({ status: 'REVERSED', amountPaise: 34012, payeeName: 'Chai Co.' }));
    await renderScreen('Result', {
      receipt: fx.receipt({ status: 'PROCESSING', amountPaise: 34012, payeeName: 'Chai Co.', payeeHandle: 'chaico@nxbk', upiRef: '429201776510' }),
      context: context({ payeeName: 'Chai Co.', payeeHandle: 'chaico@nxbk', merchant: true }),
    });
    expect(screen.getByText('Payment pending')).toBeTruthy();
    expect(screen.getByText('to Chai Co. · chaico@nxbk')).toBeTruthy();
    expect(screen.getByText("The payee's bank hasn't confirmed yet. We'll update this screen and send you a notification as soon as it does, usually within a minute.")).toBeTruthy();
    expect(screen.getByText('Debited from Savings •• 4821')).toBeTruthy();
    expect(screen.getByText("Waiting for Chai Co.'s bank")).toBeTruthy();
    expect(screen.getByText('429201776510')).toBeTruthy();
    expect(screen.getByText("If the payment can't be completed, the money comes back to your account automatically and the payment shows as Reversed.")).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(api.payment).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Payment pending')).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(api.payment).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Payment reversed')).toBeTruthy();
    expect(screen.getByText('₹340.12 to Chai Co. was reversed and is back in your account.')).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    expect(api.payment).toHaveBeenCalledTimes(2);
  });

  it('failed: remote decline says nothing was taken', async () => {
    await renderScreen('Result', { receipt: fx.receipt({ status: 'FAILED', failureCode: 'UPI_REMOTE_DECLINED', amountPaise: 86013 }), context: context() });
    expect(screen.getByText('Payment failed')).toBeTruthy();
    expect(screen.getByText('Declined by the payee’s bank.')).toBeTruthy();
    expect(screen.getByText('No money was taken from Savings •• 4821.')).toBeTruthy();
    fireEvent.press(screen.getByText('Check in UPI history'));
    expect(currentRoute()?.name).toBe('History');
  });

  it('failed: locked PIN offers a reset', async () => {
    await renderScreen('Result', { receipt: fx.receipt({ status: 'FAILED', failureCode: 'UPI_PIN_LOCKED' }), context: context() });
    expect(screen.getByText('Your UPI PIN is locked after 3 wrong attempts.')).toBeTruthy();
    fireEvent.press(screen.getByText('Reset UPI PIN'));
    expect(currentRoute()?.name).toBe('SetPin');
  });
});
