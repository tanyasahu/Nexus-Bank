/**
 * Typed calls for the Module 08 UPI API (docs/modules/upi/technical-design.md §5),
 * sign-in/out and the banking overview. Shapes follow the built backend
 * (backend/src/modules/upi/*), which wins over the TD where they differ.
 * Dates arrive as ISO strings.
 */
import { request } from './client';

// ------------------------------------------------------------------ types

export type PaymentStatus = 'AWAITING_PIN' | 'PROCESSING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'REVERSED';
export type CollectStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';
export type PinState = 'NOT_SET' | 'ACTIVE' | 'LOCKED';

export interface LoginResult {
  customerId: string;
  activated: boolean;
  accessToken?: string; // returned by the backend; never stored by the app (ADR-0042 §4)
  expiresInSeconds?: number;
}

export interface AccountSummary {
  id: string;
  accountNumberMasked: string;
  type: 'SAVINGS' | 'CURRENT' | 'SALARY';
  status: 'ACTIVE' | 'CLOSED';
  isPrimary: boolean;
  balancePaise: number;
  availablePaise: number;
  nickname?: string | null;
}

export interface Overview {
  customer: { firstName: string; lastName: string; customerNumber: string | null; upiId: string | null };
  totals: { totalBalancePaise: number };
  accounts: AccountSummary[];
  unreadAlerts: number;
}

export interface UpiHandle {
  handle: string;
  kind: 'NAME' | 'MOBILE';
  isPrimary: boolean;
  accountId: string;
  accountLabel: string | null;
}

export interface ResolvedPayee {
  handle: string;
  name: string;
  verified: true;
  merchant?: { category: string };
  flagged: boolean;
}

export interface PinStatus {
  accountId: string;
  state: PinState;
  coolingUntil?: string;
  lockedUntil?: string;
}

export interface PinChallenge {
  challengeId: string;
  otpExpiresAt: string;
  devOtp?: string | null;
}

export interface UpiLimits {
  perPaymentPaise: number;
  dailyPaise: number;
  usedTodayPaise: number;
  coolingCapPaise?: number;
  coolingUsedPaise?: number;
  coolingUntil?: string;
}

export interface PaymentCreated {
  paymentId: string;
  status: PaymentStatus;
  payeeName: string | null;
  counterpartyName?: string;
  counterpartyHandle?: string;
  pinExpiresAt: string | null;
  /** Seconds until the PIN window closes, from the server's own clock; the app counts down from this. */
  expiresInSeconds?: number;
}

export interface Receipt {
  paymentId: string;
  status: PaymentStatus;
  upiRef: string | null;
  amountPaise: number;
  payeeName: string | null;
  /** SENT: payee; RECEIVED: payer. Older servers may omit these; use cpName()/cpHandle(). */
  counterpartyName?: string;
  counterpartyHandle?: string;
  direction?: 'SENT' | 'RECEIVED';
  payerHandle: string | null;
  payeeHandle: string | null;
  note: string | null;
  source: 'MANUAL' | 'QR' | 'COLLECT' | null;
  createdAt: string;
  completedAt: string | null;
  failureCode: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CollectRequest {
  id: string;
  requesterHandle: string;
  requesterName: string | null;
  payerHandle: string;
  payerName: string | null;
  amountPaise: number;
  note: string | null;
  status: CollectStatus;
  paymentId: string | null;
  expiresAt: string;
  /** Seconds until this request expires (server clock); the app never compares expiresAt to the device clock. */
  expiresInSeconds?: number;
  createdAt: string;
  decidedAt: string | null;
  requesterFlagged: boolean;
  requesterNew: boolean;
}

// ------------------------------------------------------------------ calls

const json = (method: 'POST' | 'PATCH', body?: unknown, idempotencyKey?: string) => ({ method, body, idempotencyKey });
const q = (v: string) => encodeURIComponent(v);

export const api = {
  // auth (existing cookie session, ADR-0042 §4)
  login: (customerIdOrMobile: string, password: string) =>
    request<LoginResult>('/auth/login', json('POST', { customerIdOrMobile, password })),
  logout: () => request<unknown>('/auth/logout', json('POST')),

  overview: () => request<Overview>('/banking/overview'),

  // handles
  handles: () => request<UpiHandle[]>('/upi/handles'),
  setHandleAccount: (handle: string, accountId: string) => request<UpiHandle>(`/upi/handles/${q(handle)}`, json('PATCH', { accountId })),
  resolve: (query: string) => request<ResolvedPayee>(`/upi/resolve?q=${q(query)}`),

  // PIN
  pinStatus: () => request<PinStatus[]>('/upi/pin/status'),
  pinStart: (b: { accountId: string; cardLast4: string; expiryMonth: number; expiryYear: number }) =>
    request<PinChallenge>('/upi/pin/start', json('POST', b)),
  pinSet: (b: { challengeId: string; otp: string; pin: string }) =>
    request<{ accountId: string; state: 'ACTIVE'; coolingUntil: string | null }>('/upi/pin', json('POST', b)),

  // payments — create and authorise move money: one Idempotency-Key per attempt, reused on retry
  limits: (accountId?: string) => request<UpiLimits>(`/upi/limits${accountId ? `?accountId=${q(accountId)}` : ''}`),
  createPayment: (
    b: { fromAccountId: string; payee: string; amountPaise: number; note?: string; source: 'MANUAL' | 'QR' },
    idempotencyKey: string,
  ) => request<PaymentCreated>('/upi/payments', json('POST', b, idempotencyKey)),
  authorize: (paymentId: string, pin: string, idempotencyKey: string) =>
    request<Receipt>(`/upi/payments/${q(paymentId)}/authorize`, json('POST', { pin }, idempotencyKey)),
  cancelPayment: (paymentId: string) => request<Receipt>(`/upi/payments/${q(paymentId)}/cancel`, json('POST')),
  payment: (paymentId: string) => request<Receipt>(`/upi/payments/${q(paymentId)}`),
  payments: (page = 1, pageSize = 20) => request<Page<Receipt>>(`/upi/payments?page=${page}&pageSize=${pageSize}`),

  // collect requests
  createCollect: (b: { payer: string; amountPaise: number; note?: string; requesterHandle?: string }, idempotencyKey: string) =>
    request<CollectRequest>('/upi/collect', json('POST', b, idempotencyKey)),
  collect: (role: 'incoming' | 'outgoing') => request<CollectRequest[]>(`/upi/collect?role=${role}`),
  approveCollect: (id: string, fromAccountId: string, idempotencyKey: string) =>
    request<PaymentCreated>(`/upi/collect/${q(id)}/approve`, json('POST', { fromAccountId }, idempotencyKey)),
  declineCollect: (id: string) => request<CollectRequest>(`/upi/collect/${q(id)}/decline`, json('POST')),
  cancelCollect: (id: string) => request<CollectRequest>(`/upi/collect/${q(id)}/cancel`, json('POST')),
};

export type Api = typeof api;
