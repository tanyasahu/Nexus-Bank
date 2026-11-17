"use client";

import { useState } from "react";
import Link from "next/link";
import { banking, type AccountType } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { newIdempotencyKey } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money, PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { rate, TIER_LABEL, TYPE_LABEL } from "@/components/banking/activity-list";

const OPTIONS: { type: AccountType; title: string; body: string }[] = [
  { type: "SAVINGS", title: "Savings", body: "Earn interest on your balance." },
  { type: "CURRENT", title: "Current", body: "For business use, with a ₹2,00,000 overdraft." },
  { type: "SALARY", title: "Salary", body: "Zero balance account for your salary credits." },
];

export default function AccountsPage() {
  const { overview, refresh } = useBanking();
  const { accounts, customer, totals } = overview;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<AccountType>("SAVINGS");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const openPanel = () => {
    setKey(newIdempotencyKey());
    setError(null);
    setCreated(null);
    setOpen(true);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const acc = await banking.openAccount(choice, key);
      await refresh();
      setCreated(acc.id);
      setOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not open the account. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const activeCount = accounts.filter((a) => a.status === "ACTIVE").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Accounts"
        subtitle={`${activeCount} ${activeCount === 1 ? "account" : "accounts"} · Customer ID ${customer.customerNumber ?? "—"}`}
        actions={!open && <Button onClick={openPanel}>Open new account</Button>}
      />

      {created && (
        <p role="status" className="rounded-control border border-success/30 bg-[#E6F4EE] p-3 text-small text-ink-900">
          Your new account is open. <Link className="font-semibold text-royal-blue underline" href={`/accounts/${created}`}>View it</Link>
        </p>
      )}

      {open && (
        <section aria-labelledby="open-acc" className="rounded-card border border-border bg-white p-5 shadow-e2 space-y-4">
          <h2 id="open-acc" className="text-h3 text-ink-900">Open a new account</h2>
          <p className="text-small text-body-secondary">Instant opening for existing customers. No new KYC needed.</p>
          <div role="radiogroup" aria-label="Account type" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {OPTIONS.map((o) => (
              <button
                key={o.type}
                type="button"
                role="radio"
                aria-checked={choice === o.type}
                onClick={() => setChoice(o.type)}
                className={cn("rounded-card border p-4 text-left", choice === o.type ? "border-royal-blue ring-2 ring-royal-blue/30" : "border-border")}
              >
                <span className="block text-body font-semibold text-ink-900">{o.title}</span>
                <span className="block text-small text-body-secondary mt-1">{o.body}</span>
              </button>
            ))}
            <div aria-disabled className="rounded-card border border-dashed border-border p-4 opacity-60">
              <span className="block text-body font-semibold text-ink-900">NRI</span>
              <span className="block text-small text-body-secondary mt-1">Requires a branch visit (sandbox)</span>
            </div>
          </div>
          {error && <p role="alert" className="text-small text-error">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={submit} loading={busy} loadingText="Opening…">Open {TYPE_LABEL[choice]} account</Button>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          </div>
        </section>
      )}

      {accounts.length === 0 ? (
        <p className="text-small text-body-secondary">You have no accounts yet.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {accounts.map((a) => (
            <article key={a.id} className={cn("rounded-card border bg-white p-5 shadow-e1 flex flex-col", a.id === created ? "border-royal-blue" : "border-border")}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-h3 text-ink-900">{TYPE_LABEL[a.type]} · {TIER_LABEL[customer.tier]}</h2>
                <span className={cn("rounded-badge px-2 py-0.5 text-small font-medium", a.status === "ACTIVE" ? "bg-[#E6F4EE] text-success" : "bg-canvas text-ink-700")}>
                  {a.status === "ACTIVE" ? "Active" : "Closed"}
                </span>
              </div>
              <p className="text-small text-body-secondary mt-1"><span className="font-mono">{a.accountNumberMasked}</span> · {a.ifsc}</p>
              <p className="text-h2 font-semibold text-ink-900 mt-3"><Money paise={a.balancePaise} /></p>
              <div className="flex items-center justify-between mt-1 text-small text-body-secondary">
                <span>{a.overdraftLimitPaise > 0 ? <>OD <Money paise={a.overdraftLimitPaise} whole /></> : `${rate(a.interestRateBps)} p.a.`}</span>
                {a.isPrimary && <span className="rounded-badge bg-module-accounts-bg px-2 py-0.5 font-medium text-module-accounts-ink">Primary</span>}
              </div>
              <div className="mt-auto pt-4 flex gap-4 text-small font-semibold">
                <Link href={`/accounts/${a.id}`} className="text-royal-blue hover:underline">View details</Link>
                {a.status === "ACTIVE" && <Link href={`/payments/transfer?from=${a.id}`} className="text-royal-blue hover:underline">Transfer</Link>}
              </div>
            </article>
          ))}
        </div>
      )}

      <section aria-label="Relationship summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-card border border-border bg-white p-5 shadow-e1">
          <p className="text-small text-body-secondary">Total relationship value</p>
          {/* Bank balances + deposits; credit cards never count (TD §9.2 item 8). Fallback for a pre-Module-03 backend. */}
          <p className="text-h2 font-semibold text-ink-900 mt-1" data-testid="relationship-value">
            <Money paise={totals.relationshipValuePaise ?? totals.totalBalancePaise} whole />
          </p>
        </div>
        <div className="rounded-card border border-border bg-white p-5 shadow-e1">
          <p className="text-small text-body-secondary">Deposits (FD + RD)</p>
          <p className="text-h2 font-semibold text-ink-900 mt-1" data-testid="deposits-total">
            <Money paise={totals.depositsPaise ?? 0} whole />
          </p>
          <Link href="/deposits" className="text-small font-semibold text-royal-blue hover:underline">
            View deposits
          </Link>
        </div>
        <div className="rounded-card border border-dashed border-border bg-white p-5">
          <p className="text-small text-body-secondary">Investments</p>
          <p className="text-body font-medium text-ink-700 mt-1">Coming in a later module</p>
        </div>
        <div className="rounded-card border border-border bg-white p-5 shadow-e1">
          <p className="text-small text-body-secondary">Relationship tier</p>
          <p className="text-h2 font-semibold text-ink-900 mt-1">{TIER_LABEL[customer.tier]}</p>
        </div>
      </section>
      <CallUsNote text="Questions about your money? Call us" />
    </div>
  );
}
