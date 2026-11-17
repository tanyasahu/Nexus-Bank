"use client";

import { useState } from "react";
import Link from "next/link";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import { banking, type PaymentRequest, type Quote } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { OtpStep, PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AccountPicker,
  COMFORT_CONFIRM_PAISE,
  ConfirmTwice,
  ErrorText,
  ReceiptView,
  SidePanel,
  Stepper,
  SummaryRows,
  FIRST_PAYMENT_WARNING,
  Warning,
  accountTypeLabel,
  errorMessage,
  useLimits,
} from "@/components/payments/shared";
import { usePayment } from "@/components/payments/use-payment";

const STEPS = ["UPI ID", "Amount", "Review", "Authenticate", "Done"];

export default function UpiPage() {
  const { overview, comfort } = useBanking();
  const limits = useLimits();
  const pay = usePayment();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const [step, setStep] = useState(0);
  const [upiText, setUpiText] = useState("");
  const [resolved, setResolved] = useState<{ upiId: string; payeeName: string; internal: boolean } | null>(null);
  const [fromId, setFromId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);

  const upiMax = limits?.upiMaxPaise ?? 1_00_000_00;
  const amountPaise = parseRupeesToPaise(amountText);
  const fromAccount = accounts.find((a) => a.id === fromId);
  const request = (): PaymentRequest | null =>
    resolved && amountPaise ? { kind: "UPI", fromAccountId: fromId, upiId: resolved.upiId, amountPaise, remarks: note.trim() || undefined } : null;

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      setResolved(await banking.resolveUpi(upiText.trim()));
      setStep(1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const review = async () => {
    const req = request();
    if (!req) return setError("Enter an amount, like 500 or 499.50.");
    if (req.amountPaise > upiMax) return setError(`UPI payments are limited to ${formatINR(upiMax, { whole: true })} each.`);
    setBusy(true);
    setError(null);
    pay.reset();
    setConfirmLarge(false);
    try {
      setQuote(await banking.quote(req));
      setStep(2);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const needsConfirm = comfort && (quote?.amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;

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
      <Stepper steps={STEPS} current={pay.receipt ? 4 : step} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="p-5 sm:p-6">
          {step === 0 && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void verify();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="upi-id">UPI ID</Label>
                <Input id="upi-id" placeholder="name@bank" value={upiText} onChange={(e) => setUpiText(e.target.value)} required autoCapitalize="none" />
              </div>
              <ErrorText>{error}</ErrorText>
              <Button type="submit" loading={busy} loadingText="Checking…">
                Check name
              </Button>
            </form>
          )}

          {step === 1 && resolved && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                void review();
              }}
            >
              <div className="rounded-control bg-canvas p-3">
                <p className="text-body font-medium text-ink-900">{resolved.payeeName}</p>
                <p className="text-small text-body-secondary">
                  {resolved.upiId} · {resolved.internal ? "NEXUS customer" : "Other UPI app (sandbox)"}
                </p>
              </div>
              <AccountPicker value={fromId} onChange={setFromId} />
              <div className="space-y-2">
                <Label htmlFor="upi-amount">Amount (₹)</Label>
                <Input id="upi-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} required aria-describedby="upi-amount-help" />
                <p id="upi-amount-help" className="text-small text-body-secondary">
                  Up to {formatINR(upiMax, { whole: true })} per UPI payment.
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
                <Button type="submit" loading={busy} loadingText="Checking…">
                  Review
                </Button>
              </div>
            </form>
          )}

          {step === 2 && quote && (
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">Check before you pay</h2>
              <SummaryRows
                rows={[
                  ["To", `${quote.payeeName} (${resolved?.upiId})`],
                  ["Amount", formatINR(quote.amountPaise)],
                  ["Mode", "UPI"],
                  ["Fee", quote.feePaise ? formatINR(quote.feePaise) : "Free"],
                  ["Total", formatINR(quote.totalPaise)],
                  ["From", fromAccount ? accountTypeLabel(fromAccount) : ""],
                ]}
              />
              {comfort && resolved && !resolved.internal && !quote.warnings.some((w) => /first payment|new person/i.test(w)) && (
                <Warning>{FIRST_PAYMENT_WARNING}</Warning>
              )}
              {quote.warnings.map((w) => (
                <Warning key={w}>{w}</Warning>
              ))}
              {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={quote.amountPaise} />}
              <ErrorText>{pay.error}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => setStep(1)} disabled={pay.submitting}>
                  Back
                </Button>
                <Button
                  disabled={needsConfirm && !confirmLarge}
                  loading={pay.submitting}
                  loadingText="Processing…"
                  onClick={async () => {
                    const req = request();
                    if (req && (await pay.create(req))) setStep(3);
                  }}
                >
                  Pay {formatINR(quote.totalPaise)}
                </Button>
              </div>
            </div>
          )}

          {step === 3 && pay.created && !pay.receipt && (
            <OtpStep
              devOtp={pay.created.devOtp}
              expiresAt={pay.created.otpExpiresAt}
              onSubmit={pay.confirm}
              onResend={pay.resend}
              submitting={pay.submitting}
              error={pay.error}
            />
          )}

          {pay.receipt && <ReceiptView receipt={pay.receipt} againHref="/payments?tab=upi" againLabel="Back to UPI" />}
        </Card>
        <SidePanel
          summary={resolved ? [["To", resolved.payeeName], ...(amountPaise ? ([["Amount", formatINR(amountPaise)]] as [string, string][]) : [])] : undefined}
          limits={limits}
        />
      </div>
    </div>
  );
}
