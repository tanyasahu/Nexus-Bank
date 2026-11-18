"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import { banking, type PaymentRequest, type Quote } from "@/lib/banking-api";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, OtpStep, PageHeader } from "@/components/banking/ui";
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
  Stepper,
  SummaryRows,
  Warning,
  accountTypeLabel,
  errorMessage,
} from "@/components/payments/shared";
import { usePayment } from "@/components/payments/use-payment";
import { LoadState, longDate, useLoad } from "@/components/products/ui";

const STEPS = ["Amount", "Review", "Authenticate", "Done"];
type Choice = "TOTAL" | "MINIMUM" | "FULL" | "CUSTOM";

/**
 * DERIVED screen (TD §12): Pay card bill is a Module 02 payment of kind
 * CARD_BILL (TD §5.2, §9.3) — same quote → create → OTP → receipt path.
 */
export default function PayCardBillPage({ params }: { params: { id: string } }) {
  const { overview, comfort } = useBanking();
  const pay = usePayment();
  const { data: card, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const [fromId, setFromId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [choice, setChoice] = useState<Choice>("TOTAL");
  const [customText, setCustomText] = useState("");
  const [step, setStep] = useState(0);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);

  const cr = card?.credit ?? null;
  // Before the first statement there is nothing "due" yet, but the joining fee and purchases can still be paid.
  useEffect(() => {
    if (cr && cr.toPayPaise === 0) setChoice(cr.outstandingPaise > 0 ? "FULL" : "CUSTOM");
    // Only when the card first loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id]);
  const options: [Choice, string, number | null][] = cr
    ? [
        ["TOTAL", "Total due", cr.toPayPaise],
        ["MINIMUM", "Minimum due", cr.minimumDuePaise],
        ["FULL", "Full outstanding", cr.outstandingPaise],
        ["CUSTOM", "Another amount", null],
      ]
    : [];
  const amountPaise = choice === "CUSTOM" ? parseRupeesToPaise(customText) : options.find(([c]) => c === choice)?.[2] ?? null;
  const fromAccount = accounts.find((a) => a.id === fromId);

  const buildRequest = (): PaymentRequest | null =>
    card && amountPaise && fromId ? { kind: "CARD_BILL", fromAccountId: fromId, cardId: card.id, amountPaise } : null;

  const review = async () => {
    const req = buildRequest();
    if (!req) return setQuoteError("Choose an amount above ₹0.");
    if (cr && req.amountPaise > cr.outstandingPaise) return setQuoteError(`That’s more than you owe. The most you can pay is ${formatINR(cr.outstandingPaise)}.`);
    setQuoting(true);
    setQuoteError(null);
    pay.reset();
    setConfirmLarge(false);
    try {
      setQuote(await banking.quote(req));
      setStep(1);
    } catch (e) {
      setQuoteError(errorMessage(e));
    } finally {
      setQuoting(false);
    }
  };

  const needsConfirm = comfort && (quote?.amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;

  return (
    <div>
      <PageHeader
        title="Pay card bill"
        subtitle={card ? `${card.productName} ••${card.panLast4}` : undefined}
        actions={
          <Button asChild variant="ghost">
            <Link href={`/cards/${params.id}`}>Cancel</Link>
          </Button>
        }
      />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && !cr && (
        <p className="rounded-control border border-border bg-white p-4 text-body text-ink-900">
          Card bills are only for credit cards. This is a debit card — purchases come straight from your account.
        </p>
      )}
      {card && cr && (
        <>
          <Stepper steps={STEPS} current={pay.receipt ? 3 : step} />
          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 p-5 sm:p-6">
              {step === 0 && (
                <form
                  className="space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void review();
                  }}
                >
                  <h2 className="text-h2 text-ink-900">How much do you want to pay?</h2>
                  {cr.outstandingPaise === 0 && <p className="rounded-control bg-canvas p-3 text-body text-ink-900">You owe nothing on this card right now.</p>}
                  <AccountPicker value={fromId} onChange={setFromId} />
                  <fieldset className="space-y-2">
                    <legend className="mb-1 text-small font-medium text-ink-900">Amount</legend>
                    {options.map(([c, label, paise]) => {
                      const disabled = c !== "CUSTOM" && !paise;
                      return (
                        <label
                          key={c}
                          htmlFor={`amt-${c}`}
                          className={cn(
                            "flex items-center justify-between gap-3 rounded-control border p-3",
                            choice === c ? "border-royal-blue bg-[#EEF2FF]" : "border-border",
                            disabled ? "opacity-50" : "cursor-pointer",
                          )}
                        >
                          <span className="flex items-center gap-3">
                            <input
                              type="radio"
                              id={`amt-${c}`}
                              name="amount-choice"
                              disabled={disabled}
                              checked={choice === c}
                              onChange={() => setChoice(c)}
                              className="h-4 w-4 accent-royal-blue"
                            />
                            <span className="text-body text-ink-900">{label}</span>
                          </span>
                          {paise !== null && <span className="text-body font-semibold text-ink-900">{formatINR(paise)}</span>}
                        </label>
                      );
                    })}
                  </fieldset>
                  {choice === "CUSTOM" && (
                    <div className="space-y-2">
                      <Label htmlFor="custom-amount">Amount (₹)</Label>
                      <Input id="custom-amount" inputMode="decimal" placeholder="0.00" value={customText} onChange={(e) => setCustomText(e.target.value)} />
                      <p className="text-small text-body-secondary">From ₹1 up to {formatINR(cr.outstandingPaise)} (what you owe).</p>
                    </div>
                  )}
                  {cr.dueDate && (
                    <p className="text-small text-body-secondary">
                      Pay by {longDate(cr.dueDate)}. Interest and late fees are not charged in this sandbox.
                    </p>
                  )}
                  <ErrorText>{quoteError}</ErrorText>
                  <Button type="submit" loading={quoting} loadingText="Checking…" disabled={cr.outstandingPaise === 0}>
                    Review
                  </Button>
                </form>
              )}

              {step === 1 && quote && !pay.created && (
                <div className="space-y-5">
                  <h2 className="text-h2 text-ink-900">Check before you pay</h2>
                  <SummaryRows
                    rows={[
                      ["To", quote.payeeName],
                      ["Amount", formatINR(quote.amountPaise)],
                      ["Fee", quote.feePaise ? formatINR(quote.feePaise) : "Free"],
                      ["Total", <strong key="t">{formatINR(quote.totalPaise)}</strong>],
                      ["From", fromAccount ? accountTypeLabel(fromAccount) : ""],
                    ]}
                  />
                  {quote.warnings.map((w) => (
                    <Warning key={w}>{w}</Warning>
                  ))}
                  {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={quote.amountPaise} />}
                  <ErrorText>{pay.error}</ErrorText>
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" variant="secondary" onClick={() => setStep(0)} disabled={pay.submitting}>
                      Back
                    </Button>
                    <Button
                      disabled={needsConfirm && !confirmLarge}
                      loading={pay.submitting}
                      loadingText="Processing…"
                      onClick={async () => {
                        const req = buildRequest();
                        if (req && (await pay.create(req))) setStep(2);
                      }}
                    >
                      Pay {formatINR(quote.totalPaise)}
                    </Button>
                  </div>
                </div>
              )}

              {step === 2 && pay.created && !pay.receipt && (
                <div className="space-y-4">
                  <h2 className="text-h2 text-ink-900">Enter your one-time password</h2>
                  <OtpStep
                    devOtp={pay.created.devOtp}
                    expiresAt={pay.created.otpExpiresAt}
                    onSubmit={pay.confirm}
                    onResend={pay.resend}
                    submitting={pay.submitting}
                    error={pay.error}
                  />
                </div>
              )}

              {pay.receipt && <ReceiptView receipt={pay.receipt} againHref={`/cards/${card.id}`} againLabel="Back to card" />}
            </Card>
            <aside className="space-y-4">
              <Card className="p-5 space-y-2">
                <h2 className="text-h3 text-ink-900">Your card</h2>
                <SummaryRows
                  rows={[
                    ["To pay", formatINR(cr.toPayPaise)],
                    ["Minimum due", cr.minimumDuePaise !== null ? formatINR(cr.minimumDuePaise) : "—"],
                    ["Outstanding", formatINR(cr.outstandingPaise)],
                    ["Available credit", formatINR(cr.availablePaise)],
                  ]}
                />
              </Card>
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
                Card bill payments don’t count toward your daily transfer limit. NEXUS will never call you to ask for this OTP.
              </p>
              <CallUsNote text="Not sure? Call us before you pay" />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
