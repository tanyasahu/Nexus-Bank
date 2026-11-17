"use client";

import { useState } from "react";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { products, type CardSummary } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { CardsHeader } from "@/components/products/cards-nav";
import { ACCOUNT_TYPE_LABEL, CardFace, LoadState, TonePill, cardStatusText, shortDate, useLoad } from "@/components/products/ui";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export default function CardsPage() {
  const [showBlocked, setShowBlocked] = useState(false);
  const { data: cards, error, loading, reload } = useLoad(() => products.cards.list(showBlocked), [showBlocked]);
  const usable = (cards ?? []).filter((c) => c.status !== "BLOCKED");
  const debit = usable.filter((c) => c.kind === "DEBIT").length;
  const credit = usable.filter((c) => c.kind === "CREDIT").length;

  return (
    <div>
      <CardsHeader tab="list" subtitle={cards ? `${plural(debit, "debit card")} · ${plural(credit, "credit card")}` : undefined} />
      <LoadState error={error} loading={loading && !cards} onRetry={reload} what="your cards" />
      {cards && (
        <div className="space-y-6">
          {cards.length === 0 && <p className="text-body text-body-secondary">You have no cards yet.</p>}
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <CardTile key={c.id} card={c} />
            ))}
            {credit === 0 && (
              <article className="flex min-w-0 flex-col items-start justify-between gap-3 rounded-card border border-dashed border-border bg-white p-5">
                <CreditCard className="h-8 w-8 text-module-cards" aria-hidden />
                <div>
                  <h2 className="text-h3 text-ink-900">No credit card yet</h2>
                  <p className="mt-1 text-small text-body-secondary">Signature Credit Card · ₹2,500 joining fee. Applications are reviewed by our team.</p>
                </div>
                <Button asChild variant="secondary">
                  <Link href="/cards/apply">Apply for a credit card</Link>
                </Button>
              </article>
            )}
          </div>
          <Button variant="ghost" onClick={() => setShowBlocked((s) => !s)} aria-pressed={showBlocked}>
            {showBlocked ? "Hide blocked cards" : "Show blocked cards"}
          </Button>
        </div>
      )}
    </div>
  );
}

function CardTile({ card }: { card: CardSummary }) {
  const { comfort } = useBanking();
  const status = cardStatusText(card.status, comfort);
  return (
    <article className="min-w-0 space-y-3" data-testid="card-tile">
      <CardFace card={card} />
      <div className="rounded-card border border-border bg-white p-4 shadow-e1 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-body font-semibold text-ink-900">{card.productName}</h2>
          <TonePill tone={status.tone} label={status.label} />
        </div>
        {card.linkedAccount && (
          <p className="text-small text-body-secondary">
            Linked to {ACCOUNT_TYPE_LABEL[card.linkedAccount.type] ?? card.linkedAccount.type} {card.linkedAccount.accountNumberMasked.slice(-4)}
          </p>
        )}
        {card.credit && (
          <p className="text-small text-body-secondary">
            {card.credit.toPayPaise > 0 ? (
              <>
                <Money paise={card.credit.toPayPaise} whole className="font-semibold text-ink-900" /> due{card.credit.dueDate ? ` ${shortDate(card.credit.dueDate)}` : ""}
              </>
            ) : (
              "Nothing to pay right now"
            )}
            {card.credit.overdue && (
              <span className="ml-2">
                <TonePill tone="failed" label="Overdue" />
              </span>
            )}
          </p>
        )}
        {card.status !== "BLOCKED" && (
          <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-small font-semibold">
            <Link href={`/cards/${card.id}`} className="text-royal-blue hover:underline">
              Details
            </Link>
            <Link href={`/cards/${card.id}/controls`} className="text-royal-blue hover:underline">
              Controls
            </Link>
            {card.kind === "CREDIT" && (
              <Link href={`/cards/${card.id}/pay`} className="text-royal-blue hover:underline">
                Pay card bill
              </Link>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
