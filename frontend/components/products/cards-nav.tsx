"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { products, type CardSummary } from "@/lib/products-api";
import { PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { RouteTabs } from "./ui";

export type CardsTab = "list" | "details" | "controls" | "block" | "pin" | "apply" | "other";

/**
 * The design's Cards tab bar: My cards / Card details / Controls & limits /
 * Block / replace / Change PIN / Apply for a card. Card tabs act on the card in
 * the URL, or else the first usable card.
 */
export function CardsHeader({ tab, cardId, subtitle }: { tab: CardsTab; cardId?: string; subtitle?: React.ReactNode }) {
  const [fallbackId, setFallbackId] = useState<string | null>(null);
  useEffect(() => {
    if (cardId) return;
    products.cards
      .list()
      .then((cards: CardSummary[]) => setFallbackId(cards.find((c) => c.status !== "BLOCKED")?.id ?? null))
      .catch(() => setFallbackId(null));
  }, [cardId]);
  const id = cardId ?? fallbackId;
  const hint = "You have no card to manage yet";
  return (
    <>
      <PageHeader
        title="Cards"
        subtitle={subtitle}
        actions={
          <Button asChild>
            <Link href="/cards/apply">Apply for a card</Link>
          </Button>
        }
      />
      <RouteTabs
        label="Cards sections"
        tabs={[
          { label: "My cards", href: "/cards", active: tab === "list" },
          { label: "Card details", href: id ? `/cards/${id}` : null, active: tab === "details", hint },
          { label: "Controls & limits", href: id ? `/cards/${id}/controls` : null, active: tab === "controls", hint },
          { label: "Block / replace", href: id ? `/cards/${id}/block` : null, active: tab === "block", hint },
          { label: "Change PIN", href: id ? `/cards/${id}/pin` : null, active: tab === "pin", hint },
          { label: "Apply for a card", href: "/cards/apply", active: tab === "apply" },
        ]}
      />
    </>
  );
}

export const cardLabel = (c: Pick<CardSummary, "productName" | "panLast4">) => `${c.productName} ••${c.panLast4}`;
