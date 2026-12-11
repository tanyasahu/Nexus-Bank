/**
 * Module 08 UPI API client (docs/modules/upi/technical-design.md §5).
 * Every route is behind the backend's ActivatedGuard; the web UPI tab only
 * pays (resolve → create → authorize with the UPI PIN). PIN set-up lives in
 * the mobile app (ADR-0042/0044).
 */
import { request } from "./api";
import { newIdempotencyKey } from "./money";

export type UpiPinState = "NOT_SET" | "ACTIVE" | "LOCKED";
export type UpiPaymentStatus = "AWAITING_PIN" | "PROCESSING" | "SUCCESS" | "FAILED" | "REVERSED" | "EXPIRED" | "CANCELLED";

export interface UpiPayee {
  handle: string;
  name: string;
  verified: true;
  merchant?: { category: string };
  flagged: boolean;
}

export interface UpiPinStatus {
  accountId: string;
  state: UpiPinState;
  coolingUntil?: string;
  lockedUntil?: string;
}

export interface UpiLimits {
  perPaymentPaise: number;
  dailyPaise: number;
  usedTodayPaise: number;
  coolingCapPaise?: number;
  coolingUsedPaise?: number;
  coolingUntil?: string;
}

export interface UpiCreated {
  paymentId: string;
  status: UpiPaymentStatus;
  payeeName: string;
  pinExpiresAt: string | null;
}

export interface UpiReceipt {
  paymentId: string;
  status: UpiPaymentStatus;
  upiRef: string | null;
  amountPaise: number;
  payeeName: string | null;
  payerHandle: string | null;
  payeeHandle: string | null;
  note?: string | null;
  createdAt: string;
  completedAt: string | null;
  failureCode: string | null;
}

const post = (body: unknown, idempotencyKey?: string): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
});

export const upi = {
  resolve: (q: string) => request<UpiPayee>(`/upi/resolve?q=${encodeURIComponent(q)}`),
  pinStatus: () => request<UpiPinStatus[]>("/upi/pin/status"),
  limits: (accountId?: string) => request<UpiLimits>(`/upi/limits${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ""}`),
  /** One key per reviewed payment, reused on retry. */
  createPayment: (p: { fromAccountId: string; payee: string; amountPaise: number; note?: string }, idempotencyKey: string) =>
    request<UpiCreated>("/upi/payments", post({ ...p, source: "MANUAL" }, idempotencyKey)),
  authorize: (id: string, pin: string, idempotencyKey = newIdempotencyKey()) =>
    request<UpiReceipt>(`/upi/payments/${id}/authorize`, post({ pin }, idempotencyKey)),
  cancel: (id: string) => request<UpiReceipt>(`/upi/payments/${id}/cancel`, post({})),
  payment: (id: string) => request<UpiReceipt>(`/upi/payments/${id}`),
};
