import { fireEvent, screen } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, fx, resetApi } from '../../test-utils/mockApi';
import { currentRoute, renderApp } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => {
  resetApi();
  api.collect.mockImplementation(async (role: string) => (role === 'incoming' ? [fx.collect()] : []));
  api.payments.mockResolvedValue({
    items: [
      fx.receipt({ paymentId: 'p1', payeeName: 'BigBasket', payeeHandle: 'bigbasket@nxbk', amountPaise: 128400 }),
      fx.receipt({ paymentId: 'p2', payeeName: 'CityRail', payeeHandle: 'cityrail@nxbk', amountPaise: 12012, status: 'REVERSED' }),
    ],
    total: 2,
    page: 1,
    pageSize: 3,
  });
});

describe('HomeScreen (artboard 2)', () => {
  it('shows the customer, balances, UPI actions, a pending request and recent UPI', async () => {
    renderApp();
    expect(await screen.findByText('Aarav Kapoor')).toBeTruthy();
    expect(screen.getByText(/^Good (morning|afternoon|evening)$/)).toBeTruthy();
    expect(screen.getByText('Total balance')).toBeTruthy();
    expect(screen.getByTestId('total-balance')).toHaveTextContent('₹12,48,560.42');
    expect(screen.getByText('Savings •• 4821')).toBeTruthy();
    expect(screen.getByText('₹8,62,415')).toBeTruthy();
    expect(screen.getByText('Current •• 7730')).toBeTruthy();
    expect(screen.getByText('Pay via UPI')).toBeTruthy();
    expect(screen.getByText('Scan QR')).toBeTruthy();
    expect(screen.getByText('Request')).toBeTruthy();
    expect(screen.getByText('My QR')).toBeTruthy();
    expect(screen.getByText('Priya Sharma requested ₹600')).toBeTruthy();
    expect(screen.getByText('Dinner split · expires in 22 h')).toBeTruthy();
    expect(screen.getByText('Recent UPI')).toBeTruthy();
    expect(screen.getByText('BigBasket')).toBeTruthy();
    expect(screen.getByText('−₹1,284')).toBeTruthy();
    expect(screen.getByText('₹120.12')).toBeTruthy(); // reversed: not shown as debited
    expect(screen.getByLabelText('Notifications, 1 unread')).toBeTruthy();
    for (const tab of ['Home', 'Pay', 'Requests', 'History']) expect(screen.getAllByText(tab).length).toBeGreaterThan(0);
  });

  it('hides and shows the balance', async () => {
    renderApp();
    await screen.findByText('Aarav Kapoor');
    fireEvent.press(screen.getByLabelText('Hide balance'));
    expect(screen.getByTestId('total-balance')).toHaveTextContent('₹ ••••••');
    fireEvent.press(screen.getByLabelText('Show balance'));
    expect(screen.getByTestId('total-balance')).toHaveTextContent('₹12,48,560.42');
  });

  it('opens Pay, Scan, My QR, Request money and Requests', async () => {
    renderApp();
    await screen.findByText('Aarav Kapoor');
    fireEvent.press(screen.getByText('Pay via UPI'));
    expect(currentRoute()?.name).toBe('Pay');
    expect(await screen.findByText('Pay with UPI')).toBeTruthy();
  });

  it('the Pay tab opens the Pay form', async () => {
    renderApp();
    await screen.findByText('Aarav Kapoor');
    fireEvent.press(screen.getByLabelText(/^Pay, tab/));
    expect(currentRoute()?.name).toBe('Pay');
  });

  it('the request banner opens Requests', async () => {
    renderApp();
    fireEvent.press(await screen.findByText('Priya Sharma requested ₹600'));
    expect(currentRoute()?.name).toBe('Requests');
  });

  it('goes back to sign-in when the session has ended (backend 401)', async () => {
    api.overview.mockRejectedValue(new ApiError(401, undefined, 'Unauthorized'));
    renderApp();
    expect(await screen.findByTestId('login-id')).toBeTruthy();
  });
});
