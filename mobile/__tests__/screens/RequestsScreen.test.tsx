import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, navRef, renderApp, renderScreen } from '../../test-utils/render';
import { act } from '@testing-library/react-native';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

const rohan = fx.collect({ id: 'req-2', requesterHandle: 'rohan.mehta@nxbk', requesterName: 'Rohan Mehta', amountPaise: 499900, note: 'Refund for order', requesterNew: true });

beforeEach(() => {
  resetApi();
  api.collect.mockImplementation(async (role: string) =>
    role === 'incoming' ? [fx.collect(), rohan, fx.collect({ id: 'req-3', status: 'APPROVED' })] : [fx.collect({ id: 'req-out', payerName: 'Meera Iyer', payerHandle: 'meera.iyer@nxbk', requesterName: 'Aarav Kapoor' })],
  );
});

async function openRequests() {
  renderApp();
  await screen.findByText('Aarav Kapoor');
  await act(async () => navRef.navigate('Tabs', { screen: 'Requests' }));
  await screen.findByText('Money requests');
}

describe('RequestsScreen (artboard 9)', () => {
  it('lists requests to pay with the approve warning and counts', async () => {
    await openRequests();
    expect(await screen.findByText('To pay (2)')).toBeTruthy();
    expect(screen.getByText('Sent (1)')).toBeTruthy();
    const priya = within(screen.getByTestId('request-req-1'));
    expect(priya.getByText('Priya Sharma')).toBeTruthy();
    expect(priya.getByText('priya.sharma@nxbk · Dinner split')).toBeTruthy();
    expect(priya.getByText('₹600')).toBeTruthy();
    expect(priya.getByText('Expires in 22 h')).toBeTruthy();
    expect(priya.getByText('Approving will send money from your account.')).toBeTruthy();
    expect(priya.getByText('Pay ₹600')).toBeTruthy();
    expect(priya.queryByTestId('request-warning')).toBeNull();
    expect(within(screen.getByTestId('request-req-3')).getByText('Paid')).toBeTruthy();
  });

  it('warns when the requester is new', async () => {
    await openRequests();
    const r = within(await screen.findByTestId('request-req-2'));
    expect(r.getByTestId('request-warning')).toHaveTextContent(
      "You've never paid Rohan before. To receive a refund you never need to approve a request or enter your PIN.",
    );
    expect(r.getByText('Approving will send money from your account.')).toBeTruthy();
  });

  it('warns when the requester is flagged', async () => {
    api.collect.mockImplementation(async (role: string) => (role === 'incoming' ? [fx.collect({ requesterFlagged: true })] : []));
    await openRequests();
    expect(await screen.findByTestId('request-warning')).toHaveTextContent(/priya\.sharma@nxbk has been reported/);
  });

  it('declines a request', async () => {
    await openRequests();
    const r = within(await screen.findByTestId('request-req-1'));
    fireEvent.press(r.getByText('Decline'));
    await waitFor(() => expect(api.declineCollect).toHaveBeenCalledWith('req-1'));
  });

  it('approve: choose the account, then the PIN screen', async () => {
    await openRequests();
    const r = within(await screen.findByTestId('request-req-1'));
    fireEvent.press(r.getByText('Pay ₹600'));
    fireEvent.press(r.getByLabelText('Pay from Savings •• 4821'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Pin'));
    expect(api.approveCollect).toHaveBeenCalledWith('req-1', 'acc-sav', expect.any(String));
    expect(currentRoute()?.params).toMatchObject({ paymentId: 'pay-c', payeeName: 'Priya Sharma', amountPaise: 60000 });
  });

  it('shows why an approval was refused', async () => {
    api.approveCollect.mockRejectedValueOnce(new ApiError(422, 'COLLECT_NOT_PENDING', 'This request has expired.'));
    await openRequests();
    const r = within(await screen.findByTestId('request-req-1'));
    fireEvent.press(r.getByText('Pay ₹600'));
    fireEvent.press(r.getByLabelText('Pay from Savings •• 4821'));
    expect(await screen.findByText('This request has expired.')).toBeTruthy();
  });

  it('sent requests can be cancelled', async () => {
    await openRequests();
    fireEvent.press(await screen.findByText('Sent (1)'));
    const r = within(await screen.findByTestId('request-req-out'));
    expect(r.getByText('Meera Iyer')).toBeTruthy();
    fireEvent.press(r.getByText('Cancel request'));
    await waitFor(() => expect(api.cancelCollect).toHaveBeenCalledWith('req-out'));
  });
});

describe('RequestMoneyScreen', () => {
  it('sends a request with an Idempotency-Key and opens Sent requests', async () => {
    await renderScreen('RequestMoney');
    expect(screen.getByText('Request money')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('request-payer'), 'meera.iyer@nxbk');
    fireEvent.changeText(screen.getByTestId('request-amount'), '600');
    fireEvent.changeText(screen.getByTestId('request-note'), 'Dinner split');
    expect(screen.getByText('Request ₹600')).toBeTruthy();
    fireEvent.press(screen.getByTestId('request-submit'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Requests'));
    expect(api.createCollect).toHaveBeenCalledWith({ payer: 'meera.iyer@nxbk', amountPaise: 60000, note: 'Dinner split' }, expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(currentRoute()?.params).toEqual({ tab: 'outgoing' });
  });

  it('shows the backend refusal (external payer) and reuses the key on retry', async () => {
    api.createCollect.mockRejectedValueOnce(new ApiError(422, 'COLLECT_PAYER_EXTERNAL', 'You can only request money from a NEXUS UPI ID.'));
    await renderScreen('RequestMoney');
    fireEvent.changeText(screen.getByTestId('request-payer'), 'someone@okbank');
    fireEvent.changeText(screen.getByTestId('request-amount'), '10');
    fireEvent.press(screen.getByTestId('request-submit'));
    expect(await screen.findByText('You can only request money from a NEXUS UPI ID.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('request-submit'));
    await waitFor(() => expect(api.createCollect).toHaveBeenCalledTimes(2));
    expect(api.createCollect.mock.calls[1][1]).toBe(api.createCollect.mock.calls[0][1]);
  });
});
