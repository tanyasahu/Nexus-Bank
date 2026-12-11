"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, RotateCcw, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import { formatDate, formatINR, newIdempotencyKey, parseRupeesToPaise } from "@/lib/money";
import { upi, type UpiCreated, type UpiLimits, type UpiPayee, type UpiPinStatus, type UpiReceipt } from "@/lib/upi-api";
import { useBanking } from "@/components/shell/banking-context";
import { PageHeader, StatusPill } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AccountPicker,
  COMFORT_CONFIRM_PAISE,
  ConfirmTwice,
  ErrorText,
  SidePanel,
  Stepper,
  SummaryRows,
  FIRST_PAYMENT_WARNING,
  Warning,
  accountTypeLabel,
  errorMessage,
  useLimits,
} from "@/components/payments/shared";

/**
 * Web UPI tab (Module 08, ADR-0043/0044): resolve → review → UPI PIN → result.
 * The UPI PIN is set up only in the mobile app; the web says so when it's missing.
 * Every call is gated server-side by ActivatedGuard.
 */
const STEPS = ["UPI ID", "Amount", "Review", "UPI PIN", "Done"];

const PIN_NOT_SET_TEXT = "You haven’t set a UPI PIN for this account yet. Set it up in the NEXUS mobile app, then come back to pay.";

const isNexusHandle = (h: string) => /@nxbk$/i.test(h);

export default function UpiPage() {
  const { overview, comfort, refresh } = useBanking();
  const bankLimits = useLimits();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const [step, setStep] = useState(0);
  const [upiText, setUpiText] = useState("");
  const [payee, setPayee] = useState<UpiPayee | null>(null);
  const [fromId, setFromId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);
  const [pins, setPins] = useState<UpiPinStatus[] | null>(null);
  const [limits, setLimits] = useState<UpiLimits | null>(null);
  const [created, setCreated] = useState<UpiCreated | null>(null);
  const [receipt, setReceipt] = useState<UpiReceipt | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    upi.pinStatus().then(setPins).catch(() => setPins([]));
  }, []);
  useEffect(() => {
    if (!fromId) return;
    upi.limits(fromId).then(setLimits).catch(() => setLimits(null));
  }, [fromId]);

  const pin = pins?.find((p) => p.accountId === fromId);
  const pinState = pin?.state ?? (pins ? "NOT_SET" : null);
  const amountPaise = parseRupeesToPaise(amountText);
  const fromAccount = accounts.find((a) => a.id === fromId);
  const perPayment = limits?.perPaymentPaise ?? 1_00_000_00;
  const cooling = limits?.coolingCapPaise != null ? limits.coolingCapPaise - (limits.coolingUsedPaise ?? 0) : null;

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      setPayee(await upi.resolve(upiText.trim()));
      setStep(1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const review = () => {
    if (!amountPaise) return setError("Enter an amount, like 500 or 499.50.");
    if (amountPaise > perPayment) return setError(`UPI payments are limited to ${formatINR(perPayment, { whole: true })} each.`);
    if (pinState === "NOT_SET") return setError(PIN_NOT_SET_TEXT);
    setError(null);
    setConfirmLarge(false);
    keyRef.current = null; // a new reviewed payment
    setStep(2);
  };

  const create = async () => {
    if (!payee || !amountPaise || busy) return;
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setError(null);
    try {
      const c = await upi.createPayment({ fromAccountId: fromId, payee: payee.handle, amountPaise, note: note.trim() || undefined }, keyRef.current);
      setCreated(c);
      setPinError(null);
      setStep(3);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "UPI_PIN_NOT_SET" ? PIN_NOT_SET_TEXT : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const authorize = async (pinValue: string) => {
    if (!created || busy) return;
    setBusy(true);
    setPinError(null);
    try {
      setReceipt(await upi.authorize(created.paymentId, pinValue));
      setStep(4);
      void refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === "UPI_PIN_EXPIRED") {
        // The prompt timed out server-side: start a new payment from review.
        keyRef.current = null;
        setCreated(null);
        setError(e.message);
        setStep(2);
      } else {
        setPinError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!created) return;
    try {
      await upi.cancel(created.paymentId);
    } catch {
      // already final or expired — either way nothing was taken
    }
    keyRef.current = null;
    setCreated(null);
    setStep(2);
  };

  const needsConfirm = comfort && (amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;

  return (
    <div>
      <PageHeader
        title="UPI payment"
        subtitle={overview.customer.upiId ? `Your UPI ID: ${overview.customer.upiId}` : undefined}
        actions={
          <Button asChild variant="ghost">
            <Link href="/payments">Cancel</Link>
          </Button>
        }
      />
      <Stepper steps={STEPS} current={step} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="p-5 sm:p-6">
          {step < 4 && pinState === "NOT_SET" && (
            <div className="mb-5 rounded-control bg-gold-bg border border-gold-border p-3 text-small text-ink-900" data-testid="upi-pin-not-set">
              <strong>No UPI PIN yet.</strong> {PIN_NOT_SET_TEXT}
            </div>
          )}
          {step < 4 && pinState === "LOCKED" && (
            <div className="mb-5" data-testid="upi-pin-locked">
              <Warning>
                Your UPI PIN for this account is locked after 3 wrong attempts
                {pin?.lockedUntil ? ` until ${formatDate(pin.lockedUntil, true)}` : ""}. You can reset it in the NEXUS mobile app.
              </Warning>
            </div>
          )}

          {step === 0 && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void verify();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="upi-id">UPI ID or mobile number</Label>
                <Input id="upi-id" placeholder="name@bank or 10-digit mobile" value={upiText} onChange={(e) => setUpiText(e.target.value)} required autoCapitalize="none" />
              </div>
              <ErrorText>{error}</ErrorText>
              <Button type="submit" loading={busy} loadingText="Checking…">
                Check name
              </Button>
            </form>
          )}

          {step === 1 && payee && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                review();
              }}
            >
              <div className="rounded-control bg-canvas p-3">
                <p className="text-body font-medium text-ink-900">{payee.name}</p>
                <p className="text-small text-body-secondary">
                  {payee.handle} · {payee.merchant ? `Merchant · ${payee.merchant.category}` : isNexusHandle(payee.handle) ? "NEXUS customer" : "Other UPI app (sandbox)"}
                </p>
              </div>
              {payee.flagged && <Warning>This UPI ID has been reported for suspected fraud. Only pay if you are sure who it is.</Warning>}
              <AccountPicker value={fromId} onChange={setFromId} />
              <div className="space-y-2">
                <Label htmlFor="upi-amount">Amount (₹)</Label>
                <Input id="upi-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} required aria-describedby="upi-amount-help" />
                <p id="upi-amount-help" className="text-small text-body-secondary">
                  Up to {formatINR(perPayment, { whole: true })} per UPI payment.
                  {cooling != null && ` New UPI PIN: up to ${formatINR(Math.max(0, cooling), { whole: true })} more until ${formatDate(limits!.coolingUntil!, true)}.`}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="upi-note">Note (optional)</Label>
                <Input id="upi-note" maxLength={60} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <ErrorText>{error}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="secondary" onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button type="submit" disabled={pinState === "NOT_SET" || pinState === "LOCKED"}>
                  Review
                </Button>
              </div>
            </form>
          )}

          {step === 2 && payee && amountPaise && (
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">Check before you pay</h2>
              <SummaryRows
                rows={[
                  ["To", `${payee.name} (${payee.handle})`],
                  ["Amount", formatINR(amountPaise)],
                  ["Mode", "UPI"],
                  ["Fee", "Free"],
                  ["Total", formatINR(amountPaise)],
                  ["From", fromAccount ? accountTypeLabel(fromAccount) : ""],
                  ...(note.trim() ? ([["Note", note.trim()]] as [string, string][]) : []),
                ]}
              />
              {payee.flagged && <Warning>This UPI ID has been reported for suspected fraud. Only pay if you are sure who it is.</Warning>}
              {comfort && !isNexusHandle(payee.handle) && <Warning>{FIRST_PAYMENT_WARNING}</Warning>}
              {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={amountPaise} />}
              <ErrorText>{error}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => setStep(1)} disabled={busy}>
                  Back
                </Button>
                <Button disabled={(needsConfirm && !confirmLarge) || pinState === "NOT_SET" || pinState === "LOCKED"} loading={busy} loadingText="Processing…" onClick={() => void create()}>
                  Pay {formatINR(amountPaise)}
                </Button>
              </div>
            </div>
          )}

          {step === 3 && created && (
            <UpiPinStep
              payeeName={created.payeeName}
              amountPaise={amountPaise ?? 0}
              expiresAt={created.pinExpiresAt}
              onSubmit={authorize}
              onCancel={cancel}
              submitting={busy}
              error={pinError}
            />
          )}

          {step === 4 && receipt && <UpiReceiptView receipt={receipt} />}
        </Card>
        <div className="space-y-4">
          <SidePanel
            summary={payee ? [["To", payee.name], ...(amountPaise ? ([["Amount", formatINR(amountPaise)]] as [string, string][]) : [])] : undefined}
            limits={bankLimits}
          />
          {limits && (
            <Card className="p-5 space-y-2" data-testid="upi-limits">
              <h2 className="text-h3 text-ink-900">UPI limits</h2>
              <SummaryRows
                rows={[
                  ["Per payment", formatINR(limits.perPaymentPaise, { whole: true })],
                  ["UPI today", `${formatINR(limits.usedTodayPaise, { whole: true })} of ${formatINR(limits.dailyPaise, { whole: true })}`],
                ]}
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function UpiPinStep({
  payeeName,
  amountPaise,
  expiresAt,
  onSubmit,
  onCancel,
  submitting,
  error,
}: {
  payeeName: string;
  amountPaise: number;
  expiresAt: string | null;
  onSubmit: (pin: string) => void;
  onCancel: () => void;
  submitting: boolean;
  error: string | null;
}) {
  const [pin, setPin] = useState("");
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(pin);
        setPin("");
      }}
    >
      <h2 className="text-h2 text-ink-900">
        Paying {formatINR(amountPaise)} to {payeeName}
      </h2>
      <div className="space-y-2">
        <Label htmlFor="upi-pin">Enter your 6-digit UPI PIN</Label>
        <Input
          id="upi-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          required
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          className="font-mono tracking-[0.3em]"
        />
        <p className="text-small text-body-secondary">
          {expiresAt ? (left > 0 ? `Enter it within ${mm}:${ss}. ` : "Time’s up — cancel and start again. ") : ""}
          Never share your UPI PIN. You only need it to send money, never to receive it.
        </p>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
          Cancel payment
        </Button>
        <Button type="submit" loading={submitting} loadingText="Checking…" disabled={pin.length !== 6}>
          Confirm and pay
        </Button>
      </div>
    </form>
  );
}

function failureReason(code: string | null): string {
  switch (code) {
    case "UPI_PIN_LOCKED":
      return "Your UPI PIN is locked after 3 wrong attempts. ";
    case "UPI_REMOTE_DECLINED":
      return "Declined by the payee’s bank. ";
    case null:
      return "";
    default:
      return `${code.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}. `;
  }
}

/** Success / pending (polled until final) / failed / reversed. */
function UpiReceiptView({ receipt: initial }: { receipt: UpiReceipt }) {
  const { refresh } = useBanking();
  const [receipt, setReceipt] = useState(initial);
  const poll = useCallback(async () => {
    try {
      const r = await upi.payment(receipt.paymentId);
      if (r.status !== "PROCESSING") {
        setReceipt(r);
        void refresh();
      }
    } catch {
      // transient — next tick
    }
  }, [receipt.paymentId, refresh]);
  useEffect(() => {
    if (receipt.status !== "PROCESSING") return;
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [receipt.status, poll]);

  const amount = formatINR(receipt.amountPaise);
  const s = receipt.status;
  const view =
    s === "SUCCESS"
      ? { headline: `${amount} sent`, Icon: CheckCircle2, tone: "text-success", text: `Paid to ${receipt.payeeName ?? receipt.payeeHandle}.` }
      : s === "PROCESSING"
        ? { headline: `${amount} is on its way`, Icon: Clock, tone: "text-warning", text: "The payee’s bank is confirming. This usually takes about a minute." }
        : s === "REVERSED"
          ? { headline: `${amount} returned`, Icon: RotateCcw, tone: "text-warning", text: "The payee’s bank couldn’t complete this payment. The money is back in your account." }
          : { headline: `${amount} didn’t go`, Icon: XCircle, tone: "text-error", text: `${failureReason(receipt.failureCode)}No money was taken.` };
  const pill = s === "SUCCESS" || s === "PROCESSING" || s === "REVERSED" ? s : "FAILED";

  return (
    <div className="space-y-6">
      <div className="text-center space-y-2">
        <view.Icon className={cn("mx-auto h-14 w-14", view.tone)} aria-hidden />
        <p className="text-display text-deep-navy" data-testid="receipt-headline">
          {view.headline}
        </p>
        <p className={cn("text-body", pill === "FAILED" ? "text-error" : "text-ink-700")} role={pill === "FAILED" ? "alert" : undefined}>
          {view.text}
        </p>
      </div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 rounded-card border border-border p-4">
        <div>
          <dt className="text-small text-body-secondary">UPI ref no.</dt>
          <dd className="font-mono text-body text-ink-900 break-all" data-testid="receipt-reference">
            {receipt.upiRef ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Status</dt>
          <dd>
            <StatusPill status={pill} />
          </dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">To</dt>
          <dd className="text-body text-ink-900 break-all">
            {receipt.payeeName} {receipt.payeeHandle ? `(${receipt.payeeHandle})` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">From</dt>
          <dd className="text-body text-ink-900 break-all">{receipt.payerHandle ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Date &amp; time</dt>
          <dd className="text-body text-ink-900">{formatDate(receipt.completedAt ?? receipt.createdAt, true)}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/payments?tab=upi">Back to UPI</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
