"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatDate, formatINR } from "@/lib/money";
import { products, type CardActivityItem, type CardDetail, type CardStatement } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money } from "@/components/banking/ui";
import { Pagination } from "@/components/banking/activity-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorText, SummaryRows, errorMessage } from "@/components/payments/shared";
import { CardsHeader } from "@/components/products/cards-nav";
import {
  ACCOUNT_TYPE_LABEL,
  CardFace,
  LoadState,
  SandboxBadge,
  StatTile,
  TonePill,
  cardStatusText,
  longDate,
  maskPan,
  useLoad,
} from "@/components/products/ui";

export default function CardDetailsPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: card, error, loading, reload } = useLoad(() => products.cards.get(params.id), [params.id]);

  return (
    <div>
      <CardsHeader tab="details" cardId={params.id} />
      <LoadState error={error} loading={loading && !card} onRetry={reload} what="your card" />
      {card && (
        <div className="space-y-6">
          {card.status === "BLOCKED" && (
            <p role="status" className="rounded-control border border-border bg-canvas p-3 text-small text-ink-900">
              This card is blocked and can’t be used. A replacement was issued — see{" "}
              <Link href="/cards" className="font-semibold text-royal-blue underline">
                My cards
              </Link>
              .
            </p>
          )}
          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <CardFace card={card} />
              {card.status !== "BLOCKED" && (
                <div className="flex flex-wrap gap-2">
                  {card.kind === "CREDIT" && (
                    <Button asChild>
                      <Link href={`/cards/${card.id}/pay`}>Pay card bill</Link>
                    </Button>
                  )}
                  <Button asChild variant="secondary">
                    <Link href={`/cards/${card.id}/controls`}>Controls &amp; limits</Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link href={`/cards/${card.id}/simulate`}>Sandbox: simulate a purchase</Link>
                  </Button>
                </div>
              )}
            </div>
            <Card className="min-w-0 p-5">
              <h2 className="text-h3 text-ink-900 mb-2">Card details</h2>
              <SummaryRows rows={detailRows(card, comfort)} />
            </Card>
          </div>
          {card.credit && <CreditSection card={card} />}
          <ActivityFeed cardId={card.id} />
          <CallUsNote text="Lost your card or see something odd? Call us" />
        </div>
      )}
    </div>
  );
}

function onOff(on: boolean) {
  return on ? "On" : "Off";
}

function detailRows(card: CardDetail, comfort: boolean): [string, React.ReactNode][] {
  const s = cardStatusText(card.status, comfort);
  const c = card.controls;
  const rows: [string, React.ReactNode][] = [
    ["Card", `${card.productName} · ${card.kind === "DEBIT" ? "Debit" : "Credit"}`],
    ["Card number", <span key="n" className="font-mono">{maskPan(card.panLast4)}</span>],
    ["Name on card", card.holderName],
    ["Valid thru", card.expiry],
    ["Network", <span key="net" className="inline-flex items-center gap-2">{card.network} <SandboxBadge /></span>],
    ["Status", <TonePill key="s" tone={s.tone} label={s.label} />],
    ["Issued on", formatDate(card.issuedAt)],
    ["PIN last set", card.pinSetAt ? formatDate(card.pinSetAt, true) : "Not changed yet"],
  ];
  if (card.linkedAccount)
    rows.push(["Linked account", `${ACCOUNT_TYPE_LABEL[card.linkedAccount.type] ?? card.linkedAccount.type} ${card.linkedAccount.accountNumberMasked}`]);
  if (card.replacesCardId) rows.push(["Replacement", "This card replaced an earlier blocked card"]);
  rows.push([
    "Controls",
    `Online ${onOff(c.onlineEnabled)} · International ${onOff(c.internationalEnabled)} · Contactless ${onOff(c.contactlessEnabled)}`,
  ]);
  rows.push([
    "Daily limits",
    `${card.kind === "DEBIT" ? `ATM ${formatINR(c.limits.atmPaise, { whole: true })} · ` : ""}In-store ${formatINR(c.limits.posPaise, { whole: true })} · Online ${formatINR(c.limits.onlinePaise, { whole: true })} · Contactless ${formatINR(c.limits.contactlessPaise, { whole: true })}`,
  ]);
  return rows;
}

const STATEMENT_STATUS: Record<CardStatement["status"], { label: string; tone: "success" | "pending" | "failed" | "neutral" }> = {
  PAID: { label: "Paid", tone: "success" },
  PARTIAL: { label: "Part paid", tone: "pending" },
  UNPAID: { label: "Not paid yet", tone: "neutral" },
  OVERDUE: { label: "Overdue", tone: "failed" },
};

function CreditSection({ card }: { card: CardDetail }) {
  const cr = card.credit!;
  const { data: statements, error, loading, reload } = useLoad(() => products.cards.statements(card.id), [card.id]);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  return (
    <section aria-labelledby="credit-h" className="space-y-4">
      <h2 id="credit-h" className="text-h2 text-ink-900">
        Credit card account
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Credit limit">
          <Money paise={cr.limitPaise} whole />
        </StatTile>
        <StatTile label="Available credit" testId="available-credit">
          <Money paise={cr.availablePaise} />
        </StatTile>
        <StatTile label="Outstanding" testId="outstanding">
          <Money paise={cr.outstandingPaise} />
        </StatTile>
        <StatTile label="To pay" testId="to-pay">
          <Money paise={cr.toPayPaise} />
        </StatTile>
      </div>
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-h3 text-ink-900">Latest statement</h3>
            {cr.dueDate ? (
              <p className="text-small text-body-secondary">
                Minimum due {cr.minimumDuePaise !== null ? formatINR(cr.minimumDuePaise) : "—"} · Pay by {longDate(cr.dueDate)}
              </p>
            ) : (
              <p className="text-small text-body-secondary">No statement yet. Statements are made on the 1st of each month and due on the 20th.</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {cr.overdue && <TonePill tone="failed" label="Overdue" />}
            {card.status !== "BLOCKED" && (
              <Button asChild>
                <Link href={`/cards/${card.id}/pay`}>Pay card bill</Link>
              </Button>
            )}
          </div>
        </div>
        <p className="text-small text-body-secondary">Interest and late fees are not charged in this sandbox. The card bill is never taken automatically.</p>
      </Card>
      <Card className="p-5">
        <h3 className="text-h3 text-ink-900 mb-2">Statements</h3>
        <LoadState error={error} loading={loading && !statements} onRetry={reload} what="statements" />
        <ErrorText>{downloadError}</ErrorText>
        {statements && statements.length === 0 && <p className="text-small text-body-secondary">No statements yet.</p>}
        {statements && statements.length > 0 && (
          <ul className="divide-y divide-border">
            {statements.map((s) => {
              const st = STATEMENT_STATUS[s.status];
              return (
                <li key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-body font-medium text-ink-900">
                      {longDate(s.periodStart)} – {longDate(s.periodEnd)}
                    </p>
                    <p className="text-small text-body-secondary">
                      Balance {formatINR(s.statementBalancePaise)} · Minimum {formatINR(s.minimumDuePaise)} · Due {longDate(s.dueDate)} · Paid since{" "}
                      {formatINR(s.paidSincePaise)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <TonePill tone={st.tone} label={st.label} />
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={downloading === s.id}
                      loadingText="Preparing PDF…"
                      onClick={async () => {
                        setDownloading(s.id);
                        setDownloadError(null);
                        try {
                          await products.cards.downloadStatement(card.id, s.id);
                        } catch (e) {
                          setDownloadError(errorMessage(e));
                        } finally {
                          setDownloading(null);
                        }
                      }}
                    >
                      Download PDF
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </section>
  );
}

const ACTIVITY_KIND: Record<CardActivityItem["kind"], string> = {
  PURCHASE: "Purchase",
  DECLINED: "Declined",
  FEE: "Fee",
  PAYMENT: "Payment",
  OTHER: "Other",
};

function ActivityFeed({ cardId }: { cardId: string }) {
  const pageSize = 10;
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: CardActivityItem[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    products.cards
      .activity(cardId, page, pageSize)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [cardId, page]);

  return (
    <Card className="p-5">
      <h2 className="text-h3 text-ink-900">Card activity</h2>
      <p className="text-small text-body-secondary mb-2">Purchases (approved and declined), fees and bill payments. History carries over to a replacement card.</p>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <p role="status" className="text-small text-body-secondary">Loading activity…</p>}
      {data && data.items.length === 0 && <p className="text-small text-body-secondary">No card activity yet.</p>}
      {data && data.items.length > 0 && (
        <>
          <ul className="divide-y divide-border" data-testid="card-activity">
            {data.items.map((t) => {
              const declined = t.kind === "DECLINED";
              return (
                <li key={t.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-body font-medium text-ink-900 break-words">{t.description}</p>
                    <p className="text-small text-body-secondary break-words">
                      {formatDate(t.date, true)} · {ACTIVITY_KIND[t.kind]}
                      {t.reference ? ` · ${t.reference}` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn("text-body font-semibold", t.amountPaise > 0 ? "text-success" : "text-ink-900", declined && "line-through text-body-secondary")}>
                      <Money paise={t.amountPaise} sign />
                    </p>
                    {declined && <TonePill tone="failed" label="Declined · not taken" />}
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination page={page} pageSize={pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
