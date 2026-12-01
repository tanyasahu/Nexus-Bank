"use client";

import { cardDeclineText } from "@/lib/restriction";
import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatINR, newIdempotencyKey, parseRupeesToPaise } from "@/lib/money";
import { products, type CardChannel, type SimulatePurchaseResult } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, SummaryRows, errorMessage } from "@/components/payments/shared";
import { CardsHeader, cardLabel } from "@/components/products/cards-nav";
import { LoadState, SandboxBadge, useLoad } from "@/components/products/ui";

const CHANNEL_LABEL: Record<CardChannel, string> = { POS: "In-store (POS)", ONLINE: "Online", CONTACTLESS: "Contactless", ATM: "ATM" };

/** DERIVED screen (TD §12): there is no card network, so purchases are simulated here. */
export default function SimulatePurchasePage({ params }: { params: { id: string } }) {
  const { refresh } = useBanking();
  const { data: card, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);
  const { data: merchants } = useLoad(() => products.cards.demoMerchants(), []);
  const [merchant, setMerchant] = useState("");
  const [amountText, setAmountText] = useState("");
  const [channel, setChannel] = useState<CardChannel>("POS");
  const [international, setInternational] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<SimulatePurchaseResult | null>(null);
  // One key per attempt; kept across a double click, cleared once a result arrives.
  const keyRef = useRef<string | null>(null);

  const channels: CardChannel[] = card?.kind === "CREDIT" ? ["POS", "ONLINE", "CONTACTLESS"] : ["POS", "ONLINE", "CONTACTLESS", "ATM"];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const amountPaise = parseRupeesToPaise(amountText);
    const name = merchant.trim();
    if (name.length < 2 || name.length > 40) return setFormError("Enter a merchant name of 2 to 40 characters.");
    if (!amountPaise || amountPaise < 100 || amountPaise > 100_000_000) return setFormError("Enter an amount from ₹1 to ₹10,00,000.");
    setFormError(null);
    setResult(null);
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    try {
      const r = await products.cards.simulatePurchase(params.id, { merchant: name, amountPaise, channel, international }, keyRef.current);
      keyRef.current = null;
      setResult(r);
      void refresh();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <CardsHeader tab="other" cardId={params.id} />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && (
        <div className="grid max-w-5xl gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="min-w-0 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-h2 text-ink-900">Sandbox: simulate a purchase</h2>
              <SandboxBadge />
            </div>
            <p className="text-small text-body-secondary">
              There is no real shop or card network in this demo. Use this to try a purchase on {cardLabel(card)}. It goes through the same checks a real card
              would — lock, channel switches, daily limits and{" "}
              {card.kind === "CREDIT" ? "available credit" : "your balance"}. Approved purchases move sandbox money.
            </p>
            {merchants && merchants.length > 0 && (
              <div className="space-y-2">
                <p className="text-small font-medium text-ink-900">Demo merchants</p>
                <div className="flex flex-wrap gap-2">
                  {merchants
                    .filter((m) => card.kind === "DEBIT" || m.channel !== "ATM")
                    .map((m) => (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => {
                          setMerchant(m.name);
                          setChannel(m.channel);
                          setInternational(m.international);
                        }}
                        className={cn(
                          "rounded-pill border px-3 py-1.5 text-small",
                          merchant === m.name ? "border-royal-blue bg-[#EEF2FF] text-ink-900" : "border-border bg-white text-ink-700",
                        )}
                      >
                        {m.name} · {CHANNEL_LABEL[m.channel]}
                        {m.international ? " · International" : ""}
                      </button>
                    ))}
                </div>
              </div>
            )}
            <form className="space-y-4" onSubmit={submit} noValidate>
              <div className="space-y-2">
                <Label htmlFor="merchant">Merchant</Label>
                <Input id="merchant" maxLength={40} value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="e.g. Sandbox Grocers" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="purchase-amount">Amount (₹)</Label>
                <Input id="purchase-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0.00" />
              </div>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-small font-medium text-ink-900">How is it paid?</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {channels.map((c) => (
                    <label
                      key={c}
                      htmlFor={`channel-${c}`}
                      className={cn("flex cursor-pointer items-center gap-3 rounded-control border p-3", channel === c ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                    >
                      <input type="radio" id={`channel-${c}`} name="channel" checked={channel === c} onChange={() => setChannel(c)} className="h-4 w-4 accent-royal-blue" />
                      <span className="text-body text-ink-900">{CHANNEL_LABEL[c]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label htmlFor="international" className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="international"
                  checked={international}
                  onChange={(e) => setInternational(e.target.checked)}
                  className="h-5 w-5 accent-royal-blue"
                />
                <span className="text-body text-ink-900">International purchase</span>
              </label>
              <ErrorText>{formError}</ErrorText>
              <Button type="submit" loading={busy} loadingText="Processing…">
                Simulate purchase
              </Button>
            </form>
          </Card>
          <aside className="space-y-4" aria-live="polite">
            {result && <PurchaseResult result={result} isCredit={card.kind === "CREDIT"} />}
            <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
              Change what’s allowed in{" "}
              <Link href={`/cards/${card.id}/controls`} className="font-semibold text-royal-blue underline">
                Controls &amp; limits
              </Link>
              .
            </p>
            <CallUsNote text="See a payment you don’t recognise? Call us" />
          </aside>
        </div>
      )}
    </div>
  );
}

function PurchaseResult({ result, isCredit }: { result: SimulatePurchaseResult; isCredit: boolean }) {
  const approved = result.status === "APPROVED";
  return (
    <Card className="p-5 space-y-3" data-testid="purchase-result">
      <div className="flex items-center gap-2">
        {approved ? <CheckCircle2 className="h-6 w-6 text-success" aria-hidden /> : <XCircle className="h-6 w-6 text-error" aria-hidden />}
        <p className="text-h3 text-ink-900" data-testid="purchase-status">
          {approved ? "Approved" : "Declined"}
        </p>
      </div>
      {approved ? (
        <SummaryRows
          rows={[
            ["Amount", formatINR(result.amountPaise)],
            ...(result.reference ? ([["Reference", result.reference]] as [string, string][]) : []),
            ...(result.availableAfterPaise !== null
              ? ([[isCredit ? "Available credit now" : "Available balance now", formatINR(result.availableAfterPaise)]] as [string, string][])
              : []),
          ]}
        />
      ) : (
        <p role="alert" className="text-body text-error" data-testid="decline-text">
          {cardDeclineText(result.declineCode, result.declineText)}. No money was taken.
        </p>
      )}
    </Card>
  );
}
