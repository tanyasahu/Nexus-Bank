"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatDate, formatINR } from "@/lib/money";
import { banking, type Bill, type Biller, type PaymentRequest } from "@/lib/banking-api";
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
  useLimits,
} from "@/components/payments/shared";
import { usePayment } from "@/components/payments/use-payment";

const STEPS = ["Biller", "Bill", "Review", "Authenticate", "Done"];

export default function BillsPage() {
  const { overview, comfort } = useBanking();
  const limits = useLimits();
  const pay = usePayment();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const [billers, setBillers] = useState<Biller[] | null>(null);
  const [biller, setBiller] = useState<Biller | null>(null);
  const [consumer, setConsumer] = useState("");
  const [bill, setBill] = useState<Bill | null>(null);
  const [fromId, setFromId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLarge, setConfirmLarge] = useState(false);

  useEffect(() => {
    banking.billers().then(setBillers).catch((e) => setError(errorMessage(e)));
  }, []);

  const groups = useMemo(() => {
    const m = new Map<string, Biller[]>();
    billers?.forEach((b) => m.set(b.category, [...(m.get(b.category) ?? []), b]));
    return [...m.entries()];
  }, [billers]);

  const fetchBill = async () => {
    if (!biller) return;
    setBusy(true);
    setError(null);
    setBill(null);
    try {
      setBill(await banking.bill(biller.id, consumer.trim()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const request = (): PaymentRequest | null =>
    bill && biller ? { kind: "BILL", fromAccountId: fromId, billerId: biller.id, consumerNumber: bill.consumerNumber, amountPaise: bill.amountPaise } : null;

  const review = async () => {
    const req = request();
    if (!req) return;
    setBusy(true);
    setError(null);
    pay.reset();
    setConfirmLarge(false);
    try {
      await banking.quote(req);
      setStep(2);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const fromAccount = accounts.find((a) => a.id === fromId);
  const needsConfirm = comfort && (bill?.amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;

  return (
    <div>
      <PageHeader
        title="Pay a bill"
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
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">Who do you want to pay?</h2>
              {!billers && !error && <p className="text-body-secondary">Loading billers…</p>}
              <ErrorText>{error}</ErrorText>
              {groups.map(([cat, list]) => (
                <section key={cat} className="space-y-2">
                  <h3 className="text-overline uppercase text-body-secondary">{cat}</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {list.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setBiller(b);
                          setBill(null);
                          setConsumer("");
                          setError(null);
                          setStep(1);
                        }}
                        className={cn("rounded-control border p-3 text-left text-body text-ink-900 hover:bg-canvas", biller?.id === b.id ? "border-royal-blue" : "border-border")}
                      >
                        {b.name}
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {step === 1 && biller && (
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">{biller.name}</h2>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchBill();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="consumer-number">{biller.consumerLabel}</Label>
                  <Input id="consumer-number" value={consumer} onChange={(e) => setConsumer(e.target.value)} required />
                </div>
                <Button type="submit" variant="secondary" loading={busy && !bill} loadingText="Fetching…">
                  Fetch bill
                </Button>
              </form>
              {bill && (
                <>
                  <SummaryRows
                    rows={[
                      ["Name on bill", bill.customerName],
                      ["Amount due", <strong key="a">{formatINR(bill.amountPaise)}</strong>],
                      ["Due date", formatDate(bill.dueDate)],
                    ]}
                  />
                  <AccountPicker value={fromId} onChange={setFromId} />
                </>
              )}
              <ErrorText>{error}</ErrorText>
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => setStep(0)}>
                  Back
                </Button>
                {bill && (
                  <Button onClick={review} loading={busy} loadingText="Checking…">
                    Review
                  </Button>
                )}
              </div>
            </div>
          )}

          {step === 2 && bill && (
            <div className="space-y-5">
              <h2 className="text-h2 text-ink-900">Check before you pay</h2>
              <SummaryRows
                rows={[
                  ["Biller", bill.billerName],
                  [biller?.consumerLabel ?? "Consumer number", bill.consumerNumber],
                  ["Name on bill", bill.customerName],
                  ["Amount", formatINR(bill.amountPaise)],
                  ["From", fromAccount ? accountTypeLabel(fromAccount) : ""],
                ]}
              />
              {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={bill.amountPaise} />}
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
                  Pay {formatINR(bill.amountPaise)}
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

          {pay.receipt && <ReceiptView receipt={pay.receipt} againHref="/payments" againLabel="Payments & Transfers" />}
        </Card>
        <SidePanel summary={bill ? [["Biller", bill.billerName], ["Amount", formatINR(bill.amountPaise)]] : undefined} limits={limits} />
      </div>
    </div>
  );
}
