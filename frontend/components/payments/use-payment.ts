"use client";

import { useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { newIdempotencyKey } from "@/lib/money";
import { banking, type PaymentCreated, type PaymentRequest, type Receipt } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { errorMessage } from "./shared";

/**
 * create → OTP → confirm. One idempotency key per reviewed payment, reused on
 * retries and double clicks; call reset() only for a genuinely new payment.
 */
export function usePayment() {
  const { refresh } = useBanking();
  const keyRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const [created, setCreated] = useState<PaymentCreated | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    keyRef.current = null;
    setCreated(null);
    setReceipt(null);
    setError(null);
  };

  const create = async (req: PaymentRequest): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    keyRef.current ??= newIdempotencyKey();
    setSubmitting(true);
    setError(null);
    try {
      const c = await banking.createPayment(req, keyRef.current);
      setCreated(c);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const confirm = async (otp: string) => {
    if (!created || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const r = await banking.confirmPayment(created.paymentId, otp);
      setReceipt(r);
      void refresh();
    } catch (e) {
      // A business-rule failure after OTP leaves no payment to retry; stay on the OTP step either way.
      setError(e instanceof ApiError && e.code === "OTP_INVALID" ? e.message : errorMessage(e));
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const resend = async () => {
    if (!created) return;
    setError(null);
    try {
      const c = await banking.resendPaymentOtp(created.paymentId);
      setCreated({ ...created, ...c });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return { created, receipt, submitting, error, setError, create, confirm, resend, reset };
}
