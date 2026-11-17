"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { formatINR, parseRupeesToPaise } from "@/lib/money";
import { products, type CardDetail, type ChannelAmounts, type ControlsPatch } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, errorMessage } from "@/components/payments/shared";
import { CardsHeader, cardLabel } from "@/components/products/cards-nav";
import { LoadState, TonePill, cardStatusText, useLoad } from "@/components/products/ui";

/** Limits move in steps of ₹1,000 (ADR-0019 §3). */
const STEP_PAISE = 1_000_00;

const CHANNELS: { key: keyof ChannelAmounts; label: string; usageKey: keyof ChannelAmounts }[] = [
  { key: "atmPaise", label: "ATM withdrawals", usageKey: "atmPaise" },
  { key: "posPaise", label: "In-store (POS)", usageKey: "posPaise" },
  { key: "onlinePaise", label: "Online", usageKey: "onlinePaise" },
  { key: "contactlessPaise", label: "Contactless", usageKey: "contactlessPaise" },
];

export default function CardControlsPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: card, setData: setCard, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const run = async (what: string, fn: () => Promise<CardDetail>, done: string) => {
    setBusy(what);
    setActionError(null);
    setSaved(null);
    try {
      setCard(await fn());
      setSaved(done);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const patch = (p: ControlsPatch, what: string, done: string) => run(what, () => products.cards.updateControls(params.id, p), done);

  return (
    <div>
      <CardsHeader tab="controls" cardId={params.id} />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && (
        <div className="max-w-3xl space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-h2 text-ink-900 break-words">{cardLabel(card)}</h2>
            <TonePill {...cardStatusText(card.status, comfort)} />
          </div>
          <p className="text-small text-body-secondary">Changes take effect immediately. No code is needed.</p>
          {saved && (
            <p role="status" className="rounded-control border border-success/30 bg-[#E6F4EE] p-3 text-small text-ink-900">
              {saved}
            </p>
          )}
          <ErrorText>{actionError}</ErrorText>

          {card.status === "BLOCKED" ? (
            <p className="rounded-control border border-border bg-canvas p-3 text-body text-ink-900">This card is blocked, so its controls can’t be changed.</p>
          ) : (
            <>
              <Card className="p-5 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-h3 text-ink-900">{card.status === "LOCKED" ? "Card is locked" : "Lock card"}</h3>
                    <p className="text-small text-body-secondary">
                      {card.status === "LOCKED"
                        ? "All purchases and withdrawals are declined until you unlock it."
                        : "A temporary lock. Purchases are declined until you unlock it. Use Block / replace if the card is lost."}
                    </p>
                  </div>
                  {card.status === "LOCKED" ? (
                    <Button loading={busy === "lock"} loadingText="Unlocking…" onClick={() => run("lock", () => products.cards.unlock(card.id), "Card unlocked.")}>
                      Unlock card
                    </Button>
                  ) : (
                    <Button variant="secondary" loading={busy === "lock"} loadingText="Locking…" onClick={() => run("lock", () => products.cards.lock(card.id), "Card locked.")}>
                      Lock card
                    </Button>
                  )}
                </div>
              </Card>

              <Card className="p-5 space-y-1">
                <h3 className="text-h3 text-ink-900 mb-2">Where the card works</h3>
                <Toggle
                  id="online"
                  label="Online payments"
                  checked={card.controls.onlineEnabled}
                  busy={busy === "online"}
                  onChange={(v) => patch({ onlineEnabled: v }, "online", v ? "Online payments turned on." : "Online payments turned off.")}
                />
                <Toggle
                  id="international"
                  label="International use"
                  checked={card.controls.internationalEnabled}
                  busy={busy === "international"}
                  onChange={(v) => patch({ internationalEnabled: v }, "international", v ? "International use turned on." : "International use turned off.")}
                />
                <Toggle
                  id="contactless"
                  label="Contactless (tap to pay)"
                  hint={`At most ${formatINR(card.controls.contactlessPerTxnCapPaise, { whole: true })} per tap.`}
                  checked={card.controls.contactlessEnabled}
                  busy={busy === "contactless"}
                  onChange={(v) => patch({ contactlessEnabled: v }, "contactless", v ? "Contactless turned on." : "Contactless turned off.")}
                />
                <p className="pt-2 text-small text-body-secondary">
                  {card.kind === "DEBIT" ? "ATM and in-store use are always on while the card is active." : "In-store use is always on while the card is active."}
                </p>
              </Card>

              <LimitsForm card={card} busy={busy === "limits"} onSave={(limits) => patch({ limits }, "limits", "Daily limits saved.")} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Toggle({ id, label, hint, checked, busy, onChange }: { id: string; label: string; hint?: string; checked: boolean; busy: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-body text-ink-900">
          {label}
        </p>
        {hint && <p className="text-small text-body-secondary">{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        disabled={busy}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-8 w-14 shrink-0 items-center rounded-pill transition-colors disabled:opacity-50",
          checked ? "bg-royal-blue" : "bg-slate-400",
        )}
      >
        <span className={cn("inline-block h-6 w-6 rounded-full bg-white shadow-e1 transition-transform", checked ? "translate-x-7" : "translate-x-1")} />
        <span className="sr-only">{checked ? "On" : "Off"}</span>
      </button>
    </div>
  );
}

function LimitsForm({ card, busy, onSave }: { card: CardDetail; busy: boolean; onSave: (l: Partial<ChannelAmounts>) => void }) {
  const credit = card.kind === "CREDIT";
  const [text, setText] = useState<Record<keyof ChannelAmounts, string>>(() => toText(card.controls.limits));
  const [errors, setErrors] = useState<Partial<Record<keyof ChannelAmounts, string>>>({});
  useEffect(() => setText(toText(card.controls.limits)), [card.controls.limits]);

  const rows = CHANNELS.filter((c) => !(credit && c.key === "atmPaise"));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Partial<Record<keyof ChannelAmounts, string>> = {};
    const changed: Partial<ChannelAmounts> = {};
    for (const { key, label } of rows) {
      const v = parseRupeesToPaise(text[key]);
      const max = card.controls.maxLimits[key];
      if (v === null) errs[key] = `Enter a ${label.toLowerCase()} limit in rupees.`;
      else if (v % STEP_PAISE !== 0) errs[key] = "Use steps of ₹1,000.";
      else if (v > max) errs[key] = `The most you can set is ${formatINR(max, { whole: true })}.`;
      else if (v !== card.controls.limits[key]) changed[key] = v;
    }
    setErrors(errs);
    if (Object.keys(errs).length === 0 && Object.keys(changed).length > 0) onSave(changed);
  };

  return (
    <Card className="p-5">
      <form className="space-y-5" onSubmit={submit} noValidate>
        <div>
          <h3 className="text-h3 text-ink-900">Daily limits</h3>
          <p className="text-small text-body-secondary">Steps of ₹1,000. ₹0 blocks that channel. Today’s use carries over if the card is replaced.</p>
        </div>
        {credit && <p className="rounded-control bg-canvas p-3 text-small text-ink-700">ATM withdrawals are not available on credit cards.</p>}
        {rows.map(({ key, label, usageKey }) => {
          const max = card.controls.maxLimits[key];
          const paise = parseRupeesToPaise(text[key]) ?? 0;
          return (
            <div key={key} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Label htmlFor={`limit-${key}`}>{label} (₹)</Label>
                <span className="text-small text-body-secondary">
                  Used today <Money paise={card.usageToday[usageKey]} whole /> · Max {formatINR(max, { whole: true })}
                </span>
              </div>
              <input
                type="range"
                aria-label={`${label} limit slider`}
                min={0}
                max={max / 100}
                step={STEP_PAISE / 100}
                value={Math.min(paise, max) / 100}
                onChange={(e) => setText((t) => ({ ...t, [key]: e.target.value }))}
                className="w-full accent-royal-blue"
              />
              <Input
                id={`limit-${key}`}
                inputMode="numeric"
                value={text[key]}
                error={!!errors[key]}
                aria-describedby={errors[key] ? `limit-${key}-err` : undefined}
                onChange={(e) => setText((t) => ({ ...t, [key]: e.target.value }))}
              />
              {errors[key] && (
                <p id={`limit-${key}-err`} role="alert" className="text-small text-error">
                  {errors[key]}
                </p>
              )}
            </div>
          );
        })}
        <Button type="submit" loading={busy} loadingText="Saving…">
          Save limits
        </Button>
      </form>
    </Card>
  );
}

function toText(l: ChannelAmounts): Record<keyof ChannelAmounts, string> {
  return {
    atmPaise: String(l.atmPaise / 100),
    posPaise: String(l.posPaise / 100),
    onlinePaise: String(l.onlinePaise / 100),
    contactlessPaise: String(l.contactlessPaise / 100),
  };
}
