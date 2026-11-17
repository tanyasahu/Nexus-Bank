"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { banking } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { DateRange, isoDay, TYPE_LABEL } from "@/components/banking/activity-list";

type Preset = "last-month" | "last-3" | "fy" | "custom";

function presetRange(p: Preset): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (p === "last-month") return { from: isoDay(new Date(y, m - 1, 1)), to: isoDay(new Date(y, m, 0)) };
  if (p === "last-3") return { from: isoDay(new Date(y, m - 3, 1)), to: isoDay(new Date(y, m, 0)) };
  const fyStart = m >= 3 ? y : y - 1;
  return { from: isoDay(new Date(fyStart, 3, 1)), to: isoDay(now) };
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "last-month", label: "Last month" },
  { value: "last-3", label: "Last 3 months" },
  { value: "fy", label: "This financial year" },
  { value: "custom", label: "Custom" },
];

export default function StatementsPage() {
  return (
    <Suspense fallback={<p role="status" className="text-small text-body-secondary">Loading…</p>}>
      <Statements />
    </Suspense>
  );
}

function Statements() {
  const params = useSearchParams();
  const { overview } = useBanking();
  const accounts = overview.accounts;
  const initial = accounts.find((a) => a.id === params.get("account"))?.id ?? accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "";
  const [accountId, setAccountId] = useState(initial);
  const [preset, setPreset] = useState<Preset>("last-month");
  const [range, setRange] = useState(presetRange("last-month"));
  const [format, setFormat] = useState<"pdf" | "csv">("pdf");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const pick = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await banking.downloadStatement(accountId, { from: range.from, to: range.to, format });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not download the statement. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean) => cn("rounded-pill border px-3 py-1.5 text-small font-medium", on ? "border-royal-blue bg-royal-blue text-white" : "border-border bg-white text-ink-700");

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader title="Statements" subtitle="Download an account statement as PDF or CSV" />
      {accounts.length === 0 ? (
        <p className="text-small text-body-secondary">You have no accounts yet.</p>
      ) : (
        <form onSubmit={submit} className="rounded-card border border-border bg-white p-5 shadow-e1 space-y-5">
          <div className="space-y-1">
            <Label htmlFor="st-account">Account</Label>
            <select id="st-account" className="w-full min-h-control rounded-control border border-border bg-white px-3 text-body text-ink-900" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{TYPE_LABEL[a.type]} account · {a.accountNumberMasked}</option>
              ))}
            </select>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-small font-medium text-ink-900">Period</legend>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p.value} type="button" aria-pressed={preset === p.value} onClick={() => pick(p.value)} className={chip(preset === p.value)}>{p.label}</button>
              ))}
            </div>
            {preset === "custom" && <DateRange idPrefix="st" from={range.from} to={range.to} onChange={setRange} />}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-small font-medium text-ink-900">Format</legend>
            <div className="flex gap-2">
              {(["pdf", "csv"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)} className={chip(format === f)}>{f.toUpperCase()}</button>
              ))}
            </div>
          </fieldset>
          {error && <p role="alert" className="text-small text-error">{error}</p>}
          {done && <p role="status" className="text-small text-success">Your statement has been downloaded.</p>}
          <Button type="submit" loading={busy} loadingText="Preparing…" disabled={!accountId || !range.from || !range.to}>Download</Button>
        </form>
      )}
      <CallUsNote text="Questions about your money? Call us" />
    </div>
  );
}
