"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { formatDate } from "@/lib/money";
import { products } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, Stepper } from "@/components/payments/shared";
import { CardsHeader, cardLabel } from "@/components/products/cards-nav";
import { ActionFailed, LoadState, useLoad, useProductAction } from "@/components/products/ui";

const STEPS = ["Request code", "New PIN", "Done"];

/** Mirrors the backend rule (TD §5.2) for instant feedback; the server re-checks. */
function pinProblem(pin: string): string | null {
  if (!/^\d{4}$/.test(pin)) return "Your PIN must be exactly 4 digits.";
  if (/^(\d)\1{3}$/.test(pin)) return "Don’t use the same digit four times.";
  const d = pin.split("").map(Number);
  const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  if (up || down) return "Don’t use a straight run like 1234 or 4321.";
  return null;
}

export default function ChangePinPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: card, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);
  const action = useProductAction<{ pinSetAt: string }>();
  const [otp, setOtp] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const outcome = action.outcome;
  const done = outcome?.status === "DONE";

  // Never keep PIN digits in state once the change is finished, or when leaving the page.
  useEffect(() => {
    if (done) {
      setPin("");
      setPin2("");
      setOtp("");
    }
  }, [done]);
  useEffect(
    () => () => {
      setPin("");
      setPin2("");
    },
    [],
  );

  const step = outcome?.status === "DONE" ? 2 : action.created ? 1 : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = pinProblem(pin);
    if (problem) return setFormError(problem);
    if (pin !== pin2) return setFormError("The two PINs don’t match.");
    setFormError(null);
    void action.confirm(otp, { newPin: pin, confirmPin: pin2 });
  };

  const restart = () => {
    action.reset();
    setOtp("");
    setPin("");
    setPin2("");
  };

  return (
    <div>
      <CardsHeader tab="pin" cardId={params.id} />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && (
        <div className="grid max-w-4xl gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Card className="min-w-0 p-5 sm:p-6">
            <Stepper steps={STEPS} current={step} />
            {card.status !== "ACTIVE" ? (
              <p className="text-body text-ink-900">
                {card.status === "LOCKED" ? "Unlock the card first to change its PIN." : "This card is blocked, so its PIN can’t be changed."}
              </p>
            ) : outcome?.status === "FAILED" ? (
              <ActionFailed code={outcome.failureCode} onRestart={restart} />
            ) : outcome?.status === "DONE" ? (
              <div className="space-y-4 text-center" data-testid="pin-done">
                <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
                <p className="text-h2 text-deep-navy">PIN changed</p>
                <p className="text-body text-ink-700">
                  Your new PIN for card ••{card.panLast4} works straight away
                  {outcome.result?.pinSetAt ? ` (set ${formatDate(outcome.result.pinSetAt, true)})` : ""}.
                </p>
                <Button asChild>
                  <Link href={`/cards/${card.id}`}>Back to card details</Link>
                </Button>
              </div>
            ) : !action.created ? (
              <div className="space-y-4">
                <h2 className="text-h2 text-ink-900 break-words">Change PIN for {cardLabel(card)}</h2>
                <p className="text-body text-ink-700">We’ll show you a one-time password, then you choose a new 4-digit PIN.</p>
                <ErrorText>{action.error}</ErrorText>
                <Button
                  loading={action.submitting}
                  loadingText="Sending code…"
                  onClick={() => void action.create((key) => products.cards.requestPinChange(card.id, key))}
                >
                  Send me a code
                </Button>
              </div>
            ) : (
              <form className="space-y-4" onSubmit={submit} noValidate>
                <h2 className="text-h2 text-ink-900">Enter the code and your new PIN</h2>
                <div className="rounded-control border border-warning/30 bg-[#FEF4E2] p-3 text-small text-ink-900">
                  <strong>Sandbox:</strong> no SMS is sent. Your one-time password is shown here instead.
                  {action.created.devOtp && (
                    <p className="mt-2 font-mono text-h2 tracking-[0.3em]" data-testid="dev-payment-otp">
                      {action.created.devOtp}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pin-otp">One-time password</Label>
                  <Input
                    id="pin-otp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="new-pin">New PIN</Label>
                    <Input
                      id="new-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={4}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="confirm-pin">Confirm new PIN</Label>
                    <Input
                      id="confirm-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={4}
                      value={pin2}
                      onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                </div>
                <p className="text-small text-body-secondary">4 digits. Not all the same digit, and not a straight run like 1234. NEXUS never stores your PIN.</p>
                <ErrorText>{formError ?? action.error}</ErrorText>
                <div className="flex flex-wrap gap-3">
                  <Button type="submit" loading={action.submitting} loadingText="Checking…" disabled={otp.length !== 6 || pin.length !== 4 || pin2.length !== 4}>
                    Change PIN
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => void action.resend()}>
                    {comfort ? "Need more time? Send a new code" : "Resend code"}
                  </Button>
                </div>
              </form>
            )}
          </Card>
          <aside className="space-y-4">
            <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">NEXUS will never call you to ask for your PIN or this code.</p>
            <CallUsNote text="Not sure? Call us" />
          </aside>
        </div>
      )}
    </div>
  );
}
