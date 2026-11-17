"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatINR, parseRupeesToPaise } from "@/lib/money";
import { banking, type Beneficiary, type PaymentRequest, type Quote } from "@/lib/banking-api";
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
  accountTypeLabel,
  errorMessage,
  modeLabel,
  useLimits,
} from "@/components/payments/shared";
import { usePayment } from "@/components/payments/use-payment";

const STEPS = ["Beneficiary", "Amount", "Remarks", "Review", "Authenticate", "Done"];
type ExtMode = "NEFT" | "IMPS" | "RTGS";
type Payee = { kind: "ben"; ben: Beneficiary } | { kind: "own"; accountId: string };

export default function TransferPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <TransferWizard />
    </Suspense>
  );
}

function TransferWizard() {
  const params = useSearchParams();
  const { overview, comfort } = useBanking();
  const limits = useLimits();
  const pay = usePayment();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");

  const [step, setStep] = useState(0);
  const [bens, setBens] = useState<Beneficiary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payee, setPayee] = useState<Payee | null>(null);
  const [fromId, setFromId] = useState(() => {
    const f = params.get("from");
    return accounts.find((a) => a.id === f)?.id ?? accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "";
  });
  const [amountText, setAmountText] = useState("");
  const [mode, setMode] = useState<ExtMode>("IMPS");
  const [remarks, setRemarks] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);

  useEffect(() => {
    banking
      .beneficiaries()
      .then((list) => {
        setBens(list);
        const pre = list.find((b) => b.id === params.get("beneficiary"));
        if (pre) {
          setPayee({ kind: "ben", ben: pre });
          setStep(1);
        }
      })
      .catch((e) => setLoadError(errorMessage(e)));
    // Only the initial query string matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const amountPaise = parseRupeesToPaise(amountText);
  const isExternal = payee?.kind === "ben" && payee.ben.kind === "EXTERNAL";
  const ownTarget = payee?.kind === "own" ? accounts.find((a) => a.id === payee.accountId) : undefined;
  const payeeName = payee?.kind === "ben" ? payee.ben.nickname || payee.ben.name : ownTarget ? `Own account · ${accountTypeLabel(ownTarget)}` : "";
  const fromAccount = accounts.find((a) => a.id === fromId);
  const cooling = payee?.kind === "ben" && payee.ben.coolingUntil && new Date(payee.ben.coolingUntil) > new Date() ? payee.ben : null;

  const buildRequest = (): PaymentRequest | null => {
    if (!payee || !amountPaise || !fromId) return null;
    const r = remarks.trim() || undefined;
    if (payee.kind === "own") return { kind: "TRANSFER", fromAccountId: fromId, toOwnAccountId: payee.accountId, amountPaise, remarks: r };
    return { kind: "TRANSFER", fromAccountId: fromId, beneficiaryId: payee.ben.id, mode: isExternal ? mode : "INTERNAL", amountPaise, remarks: r };
  };

  const runQuote = async (next: number) => {
    const req = buildRequest();
    if (!req) {
      setQuoteError("Enter an amount, like 2500 or 2500.50.");
      return;
    }
    setQuoting(true);
    setQuoteError(null);
    try {
      setQuote(await banking.quote(req));
      setStep(next);
    } catch (e) {
      setQuoteError(errorMessage(e));
    } finally {
      setQuoting(false);
    }
  };

  const goReview = async () => {
    // Re-quote with remarks; a changed payment needs a new idempotency key.
    pay.reset();
    setConfirmLarge(false);
    await runQuote(3);
  };

  const summary = useMemo<[string, React.ReactNode][]>(() => {
    const rows: [string, React.ReactNode][] = [];
    if (payeeName) rows.push(["To", payeeName]);
    if (amountPaise && step >= 1) rows.push(["Amount", formatINR(amountPaise)]);
    if (quote && step >= 3) {
      rows.push(["Mode", modeLabel(quote.mode)]);
      rows.push(["Fee", quote.feePaise ? formatINR(quote.feePaise) : "Free"]);
    }
    return rows;
  }, [payeeName, amountPaise, quote, step]);

  const needsConfirm = comfort && (quote?.amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;
  const otherOwn = accounts.filter((a) => a.id !== fromId);

  return (
    <div>
      <PageHeader
        title="Transfer money"
        actions={
          <Button asChild variant="ghost">
            <Link href="/payments">Cancel</Link>
          </Button>
        }
      />
      <Stepper steps={STEPS} current={pay.receipt ? 5 : step} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="p-5 sm:p-6">
          {step === 0 && (
            <div className="space-y-4">
              <h2 className="text-h2 text-ink-900">Who are you sending to?</h2>
              <ErrorText>{loadError}</ErrorText>
              {!bens && !loadError && <p className="text-body-secondary">Loading your payees…</p>}
              {bens && bens.length === 0 && <p className="text-body-secondary">No beneficiaries yet. Add a payee to send money with.</p>}
              <ul className="space-y-2">
                {bens?.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPayee({ kind: "ben", ben: b });
                        setMode("IMPS");
                        setStep(1);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-control border p-3 text-left hover:bg-canvas",
                        payee?.kind === "ben" && payee.ben.id === b.id ? "border-royal-blue" : "border-border",
                      )}
                    >
                      <span>
                        <span className="block text-body font-medium text-ink-900">{b.nickname ? `${b.nickname} (${b.name})` : b.name}</span>
                        <span className="block text-small text-body-secondary">
                          {b.bankName} · {b.accountNumberMasked}
                        </span>
                      </span>
                      <span className="text-small text-royal-blue">Choose</span>
                    </button>
                  </li>
                ))}
              </ul>
              {accounts.length > 1 && (
                <div className="space-y-2">
                  <h3 className="text-h3 text-ink-900">Between your own accounts</h3>
                  {accounts.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        setPayee({ kind: "own", accountId: a.id });
                        if (fromId === a.id) setFromId(accounts.find((x) => x.id !== a.id)?.id ?? "");
                        setStep(1);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-control border border-border p-3 text-left hover:bg-canvas"
                    >
                      <span className="text-body text-ink-900">Own account · {accountTypeLabel(a)}</span>
                      <span className="text-small text-royal-blue">Choose</span>
                    </button>
                  ))}
                </div>
              )}
              <Button asChild variant="secondary">
                <Link href="/beneficiaries?add=1">Add a new person</Link>
              </Button>
            </div>
          )}

          {step === 1 && payee && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                void runQuote(2);
              }}
            >
              <h2 className="text-h2 text-ink-900">How much to {payeeName}?</h2>
              <AccountPicker value={fromId} onChange={setFromId} exclude={payee.kind === "own" ? payee.accountId : undefined} />
              <div className="space-y-2">
                <Label htmlFor="amount">Amount (₹)</Label>
                <Input
                  id="amount"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amountText}
                  onChange={(e) => setAmountText(e.target.value)}
                  aria-describedby="amount-help"
                  required
                />
                <p id="amount-help" className="text-small text-body-secondary">
                  {fromAccount && (
                    <>
                      Available in {accountTypeLabel(fromAccount)}: {formatINR(fromAccount.availablePaise)}.{" "}
                    </>
                  )}
                  {cooling &&
                    `New person — up to ${formatINR(cooling.remainingCoolingLimitPaise ?? 0)} left until ${formatDate(cooling.coolingUntil!, true)}.`}
                </p>
              </div>
              {isExternal ? (
                <fieldset className="space-y-2">
                  <legend className="text-small font-medium text-ink-900 mb-1">Transfer mode</legend>
                  {(
                    [
                      ["IMPS", "Within minutes · up to ₹5,00,000 · ₹5.90 fee"],
                      ["NEFT", "Runs 24×7 · usually within 30 minutes · any amount · free"],
                      ["RTGS", "For ₹2,00,000 and above · free"],
                    ] as [ExtMode, string][]
                  ).map(([m, rule]) => (
                    <label
                      key={m}
                      htmlFor={`mode-${m}`}
                      className={cn("flex cursor-pointer items-start gap-3 rounded-control border p-3", mode === m ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                    >
                      <input type="radio" id={`mode-${m}`} name="mode" checked={mode === m} onChange={() => setMode(m)} className="mt-1 h-4 w-4 accent-royal-blue" />
                      <span>
                        <span className="block text-body font-medium text-ink-900">{m}</span>
                        <span className="block text-small text-body-secondary">{rule}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : (
                <p className="rounded-control bg-canvas p-3 text-small text-ink-700">NEXUS to NEXUS — instant, free.</p>
              )}
              <ErrorText>{quoteError}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="secondary" onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button type="submit" loading={quoting} loadingText="Checking…">
                  Continue
                </Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                void goReview();
              }}
            >
              <h2 className="text-h2 text-ink-900">Add a note (optional)</h2>
              <div className="space-y-2">
                <Label htmlFor="remarks">Remarks</Label>
                <Input id="remarks" maxLength={60} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Rent for December" />
                <p className="text-small text-body-secondary">{60 - remarks.length} characters left</p>
              </div>
              <ErrorText>{quoteError}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button type="submit" loading={quoting} loadingText="Checking…">
                  Review
                </Button>
              </div>
            </form>
          )}

          {step === 3 && quote && (
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">Check before you send</h2>
              <SummaryRows
                rows={[
                  ["To", quote.payeeName || payeeName],
                  ["Amount", formatINR(quote.amountPaise)],
                  ["Mode", modeLabel(quote.mode) + (quote.mode === "INTERNAL" ? " · instant, free" : "")],
                  ["Fee", quote.feePaise ? formatINR(quote.feePaise) : "Free"],
                  ["Total", <strong key="t">{formatINR(quote.totalPaise)}</strong>],
                  ["From", fromAccount ? accountTypeLabel(fromAccount) : ""],
                  ...(remarks.trim() ? ([["Remarks", remarks.trim()]] as [string, string][]) : []),
                ]}
              />
              {cooling && (
                <Warning>First payment to a new person. Make sure you know them — NEXUS will never ask you to send money to “verify” your account.</Warning>
              )}
              {quote.warnings.map((w) => (
                <Warning key={w}>{w}</Warning>
              ))}
              {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={quote.amountPaise} />}
              <ErrorText>{pay.error}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="secondary" onClick={() => setStep(2)} disabled={pay.submitting}>
                  Back
                </Button>
                <Button
                  disabled={needsConfirm && !confirmLarge}
                  loading={pay.submitting}
                  loadingText="Processing…"
                  onClick={async () => {
                    const req = buildRequest();
                    if (req && (await pay.create(req))) setStep(4);
                  }}
                >
                  Send {formatINR(quote.totalPaise)}
                </Button>
              </div>
            </div>
          )}

          {step === 4 && pay.created && !pay.receipt && (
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

          {pay.receipt && <ReceiptView receipt={pay.receipt} againHref="/payments" againLabel="Payments & Transfers" />}
        </Card>
        <SidePanel summary={pay.receipt ? [["To", pay.receipt.payeeName], ["Amount", formatINR(pay.receipt.amountPaise)], ["Mode", modeLabel(pay.receipt.mode)], ["Fee", formatINR(pay.receipt.feePaise)]] : summary} limits={limits} />
      </div>
      {otherOwn.length === 0 && payee?.kind === "own" && <ErrorText>You need another account to move money between your own accounts.</ErrorText>}
    </div>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-control border border-warning/40 bg-[#FEF4E2] p-3 text-small text-ink-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
