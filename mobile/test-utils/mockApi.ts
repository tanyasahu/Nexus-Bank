/**
 * Mocked API for screen and flow tests. Use with:
 *   jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));
 * Fixtures mirror the design's demo customer (Aarav Kapoor) and the backend's response shapes.
 */
import type { Api, CollectRequest, Overview, PaymentCreated, Receipt } from '../src/api/upi';

export const NOW = new Date();
const iso = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();

export const fx = {
  overview: (): Overview => ({
    customer: { firstName: 'Aarav', lastName: 'Kapoor', customerNumber: 'NX88421937', upiId: 'aarav.kapoor@nxbk' },
    totals: { totalBalancePaise: 124856042 },
    accounts: [
      { id: 'acc-sav', accountNumberMasked: 'XXXX XXXX 4821', type: 'SAVINGS', status: 'ACTIVE', isPrimary: true, balancePaise: 86241500, availablePaise: 86241500 },
      { id: 'acc-cur', accountNumberMasked: 'XXXX XXXX 7730', type: 'CURRENT', status: 'ACTIVE', isPrimary: false, balancePaise: 38614542, availablePaise: 38614542 },
    ],
    unreadAlerts: 1,
  }),
  handles: () => [
    { handle: 'aarav.kapoor@nxbk', kind: 'NAME' as const, isPrimary: true, accountId: 'acc-sav', accountLabel: 'Savings 4821' },
    { handle: '9845012214@nxbk', kind: 'MOBILE' as const, isPrimary: false, accountId: 'acc-sav', accountLabel: 'Savings 4821' },
  ],
  pins: () => [
    { accountId: 'acc-sav', state: 'ACTIVE' as const },
    { accountId: 'acc-cur', state: 'NOT_SET' as const },
  ],
  limits: () => ({ perPaymentPaise: 10000000, dailyPaise: 10000000, usedTodayPaise: 284600 }),
  receipt: (over: Partial<Receipt> = {}): Receipt => ({
    direction: 'SENT',
    counterpartyName: over.payeeName ?? 'Meera Iyer',
    counterpartyHandle: over.payeeHandle ?? 'meera.iyer@nxbk',
    paymentId: 'pay-1',
    status: 'SUCCESS',
    upiRef: '431612900420',
    amountPaise: 250000,
    payeeName: 'Meera Iyer',
    payerHandle: 'aarav.kapoor@nxbk',
    payeeHandle: 'meera.iyer@nxbk',
    note: 'Rent share',
    source: 'MANUAL',
    createdAt: iso(-60_000),
    completedAt: iso(-60_000),
    failureCode: null,
    ...over,
  }),
  created: (over: Partial<PaymentCreated> = {}): PaymentCreated => ({
    paymentId: 'pay-1',
    status: 'AWAITING_PIN',
    payeeName: 'Meera Iyer',
    pinExpiresAt: iso(5 * 60_000),
    expiresInSeconds: 300,
    ...over,
  }),
  collect: (over: Partial<CollectRequest> = {}): CollectRequest => ({
    id: 'req-1',
    requesterHandle: 'priya.sharma@nxbk',
    requesterName: 'Priya Sharma',
    payerHandle: 'aarav.kapoor@nxbk',
    payerName: 'Aarav Kapoor',
    amountPaise: 60000,
    note: 'Dinner split',
    status: 'PENDING',
    paymentId: null,
    expiresAt: iso(22 * 3_600_000 + 30 * 60_000),
    expiresInSeconds: 22 * 3600 + 1800,
    createdAt: iso(-3_600_000),
    decidedAt: null,
    requesterFlagged: false,
    requesterNew: false,
    ...over,
  }),
};

type Mocked = { [K in keyof Api]: jest.Mock };

export const api = {} as Mocked;

/** Resets every call to a sensible default; tests override what they need. */
export function resetApi() {
  const m = (impl: (...a: any[]) => any) => jest.fn(impl);
  Object.assign(api, {
    login: m(async () => ({ customerId: 'c-1', activated: true })),
    logout: m(async () => ({})),
    overview: m(async () => fx.overview()),
    handles: m(async () => fx.handles()),
    setHandleAccount: m(async () => fx.handles()[0]),
    resolve: m(async (q: string) => ({ handle: q.includes('@') ? q.toLowerCase() : `${q}@nxbk`, name: 'Meera Iyer', verified: true, flagged: false })),
    pinStatus: m(async () => fx.pins()),
    pinStart: m(async () => ({ challengeId: 'acc-sav.chal', otpExpiresAt: new Date(Date.now() + 300_000).toISOString(), devOtp: '482913' })),
    pinSet: m(async () => ({ accountId: 'acc-sav', state: 'ACTIVE', coolingUntil: null })),
    limits: m(async () => fx.limits()),
    createPayment: m(async () => fx.created()),
    authorize: m(async () => fx.receipt()),
    cancelPayment: m(async () => fx.receipt({ status: 'CANCELLED' })),
    payment: m(async () => fx.receipt()),
    payments: m(async () => ({ items: [], total: 0, page: 1, pageSize: 20 })),
    createCollect: m(async () => fx.collect({ id: 'req-new' })),
    collect: m(async () => []),
    approveCollect: m(async () => fx.created({ paymentId: 'pay-c', payeeName: 'Priya Sharma' })),
    declineCollect: m(async () => fx.collect({ status: 'DECLINED' })),
    cancelCollect: m(async () => fx.collect({ status: 'CANCELLED' })),
  });
}

resetApi();
