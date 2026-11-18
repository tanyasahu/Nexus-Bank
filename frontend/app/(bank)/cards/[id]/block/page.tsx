"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/money";
import { products, type BlockReason, type CardDetail } from "@/lib/products-api";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorText, Warning, errorMessage } from "@/components/payments/shared";
import { CardsHeader, cardLabel } from "@/components/products/cards-nav";
import { CardFace, LoadState, useLoad } from "@/components/products/ui";

const REASONS: [BlockReason, string, string][] = [
  ["LOST", "Lost", "You can’t find the card."],
  ["STOLEN", "Stolen", "Someone took the card."],
  ["DAMAGED", "Damaged", "The card is broken or doesn’t work."],
];

export default function BlockCardPage({ params }: { params: { id: string } }) {
  const { data: card, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);
  const [reason, setReason] = useState<BlockReason | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<CardDetail | null>(null);
  // One key per block decision, reused on retry/double click (TD §5.2 [Idempotency-Key]).
  const keyRef = useRef<string | null>(null);

  const block = async () => {
    if (!reason || busy) return;
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setBlockError(null);
    try {
      const r = await products.cards.block(params.id, reason, keyRef.current);
      setReplacement(r.replacement);
    } catch (e) {
      setBlockError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <CardsHeader tab="block" cardId={params.id} />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && (
        <div className="grid max-w-4xl gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Card className="min-w-0 p-5 sm:p-6">
            {replacement ? (
              <div className="space-y-4" data-testid="block-done">
                <CheckCircle2 className="h-12 w-12 text-success" aria-hidden />
                <h2 className="text-h2 text-ink-900">
                  Card ••{card.panLast4} blocked. Your new card ••{replacement.panLast4} is ready.
                </h2>
                <p className="text-body text-ink-700">
                  The new card has a new number and expiry, and keeps your controls and limits.
                  {replacement.kind === "CREDIT" ? " Your balance and statements carry over." : ""}
                </p>
                <CardFace card={replacement} className="max-w-sm" />
                <div className="flex flex-wrap gap-3">
                  <Button asChild>
                    <Link href={`/cards/${replacement.id}`}>View new card</Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link href="/cards">My cards</Link>
                  </Button>
                </div>
              </div>
            ) : card.status === "BLOCKED" ? (
              <p className="text-body text-ink-900">This card is already blocked. Its replacement is in My cards.</p>
            ) : (
              <div className="space-y-5">
                <h2 className="text-h2 text-ink-900 break-words">Block {cardLabel(card)}</h2>
                <fieldset className="space-y-2">
                  <legend className="mb-1 text-small font-medium text-ink-900">Why are you blocking it?</legend>
                  {REASONS.map(([code, label, help]) => (
                    <label
                      key={code}
                      htmlFor={`reason-${code}`}
                      className={cn("flex cursor-pointer items-start gap-3 rounded-control border p-3", reason === code ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                    >
                      <input
                        type="radio"
                        id={`reason-${code}`}
                        name="reason"
                        checked={reason === code}
                        onChange={() => {
                          setReason(code);
                          setConfirming(false);
                          keyRef.current = null;
                        }}
                        className="mt-1 h-4 w-4 accent-royal-blue"
                      />
                      <span>
                        <span className="block text-body font-medium text-ink-900">{label}</span>
                        <span className="block text-small text-body-secondary">{help}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <Warning>This can’t be undone. The card is blocked for good and a replacement with a new number is issued straight away, free.</Warning>
                <ErrorText>{blockError}</ErrorText>
                {!confirming ? (
                  <Button variant="danger" disabled={!reason} onClick={() => setConfirming(true)}>
                    Block card
                  </Button>
                ) : (
                  <div className="space-y-3 rounded-control border border-error/30 bg-[#FBE9E8] p-4" role="alertdialog" aria-labelledby="confirm-block">
                    <p id="confirm-block" className="text-body font-semibold text-ink-900">
                      Block card ••{card.panLast4} now? This can’t be undone.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <Button variant="danger" loading={busy} loadingText="Blocking…" onClick={() => void block()}>
                        Yes, block and replace
                      </Button>
                      <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                        Keep my card
                      </Button>
                    </div>
                  </div>
                )}
                {card.status === "ACTIVE" && (
                  <p className="text-small text-body-secondary">
                    Only misplaced it for now?{" "}
                    <Link href={`/cards/${card.id}/controls`} className="font-semibold text-royal-blue underline">
                      Lock it instead
                    </Link>{" "}
                    — you can unlock it later.
                  </p>
                )}
              </div>
            )}
          </Card>
          <aside className="space-y-4">
            <CardFace card={card} />
            <CallUsNote text="Card lost or stolen? Call us any time" />
          </aside>
        </div>
      )}
    </div>
  );
}
