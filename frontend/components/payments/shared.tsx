"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, CheckCircle2, Clock, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import { formatDate, formatINR } from "@/lib/money";
import { banking, failureText, type AccountSummary, type Limits, type Receipt } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money, StatusPill } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError || e instanceof Error) return e.message;
  return "Something went wrong. Please try again.";
}

export function ErrorText({ children, id }: { children: React.ReactNode; id?: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="rounded-control border border-error/30 bg-[#FBE9E8] p-3 text-small text-error">
      {children}
    </p>
  );
}

export const accountTypeLabel = (a: AccountSummary) =>
  `${a.type.charAt(0)}${a.type.slice(1).toLowerCase()} ${a.accountNumberMasked.slice(-4)}`;

export function modeLabel(mode: string) {
  if (mode === "INTERNAL") return "Internal";
  if (mode === "BILLPAY") return "Bill payment";
  return mode;
}

/** Today's date in IST as YYYY-MM-DD (the sandbox clock is IST). */
export function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/**
 * Earliest start date for a schedule. Runs execute at 09:00 IST, so after 09:00
 * today is already past and the backend rejects it — offer tomorrow instead.
 */
export function earliestScheduleDate(): string {
  const hourIst = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));
  if (hourIst < 9) return todayIst();
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function useLimits() {
  const [limits, setLimits] = useState<Limits | null>(null);
  useEffect(() => {
    banking.limits().then(setLimits).catch(() => setLimits(null));
  }, []);
  return limits;
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 mb-6" aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
            <span
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded-full text-small font-semibold",
                done && "bg-teal text-white",
                active && "bg-royal-blue text-white",
                !done && !active && "bg-canvas text-ink-700 border border-border",
              )}
              aria-hidden
            >
              {done ? <Check className="h-4 w-4" /> : i + 1}
            </span>
            <span className={cn("text-small", active ? "font-semibold text-ink-900" : "text-body-secondary", !active && "hidden sm:inline")}>
              {s}
            </span>
            {i < steps.length - 1 && <span className="hidden sm:block h-px w-6 bg-border" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

export function AccountPicker({
  value,
  onChange,
  exclude,
  label = "From account",
  id = "from-account",
}: {
  value: string;
  onChange: (id: string) => void;
  exclude?: string;
  label?: string;
  id?: string;
}) {
  const { overview } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE" && a.id !== exclude);
  return (
    <fieldset className="space-y-2">
      <legend className="text-small font-medium text-ink-900 mb-1">{label}</legend>
      {accounts.map((a) => (
        <label
          key={a.id}
          htmlFor={`${id}-${a.id}`}
          className={cn(
            "flex cursor-pointer items-center justify-between gap-3 rounded-control border p-3",
            value === a.id ? "border-royal-blue bg-[#EEF2FF]" : "border-border bg-white",
          )}
        >
          <span className="flex items-center gap-3">
            <input
              type="radio"
              id={`${id}-${a.id}`}
              name={id}
              checked={value === a.id}
              onChange={() => onChange(a.id)}
              className="h-4 w-4 accent-royal-blue"
            />
            <span className="text-body text-ink-900">{accountTypeLabel(a)}</span>
          </span>
          <span className="text-small text-body-secondary text-right">
            Available <Money paise={a.availablePaise} className="font-semibold text-ink-900" />
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function SummaryRows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-start justify-between gap-4 py-2">
          <dt className="text-small text-body-secondary">{k}</dt>
          <dd className="text-body text-ink-900 text-right break-all">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Desktop side panel per the transfer wizard design. */
export function SidePanel({ summary, limits }: { summary?: [string, React.ReactNode][]; limits: Limits | null }) {
  return (
    <aside className="space-y-4">
      {summary && summary.length > 0 && (
        <Card className="p-5">
          <h2 className="text-h3 text-ink-900 mb-2">Summary</h2>
          <SummaryRows rows={summary} />
        </Card>
      )}
      <Card className="p-5 space-y-3">
        <h2 className="text-h3 text-ink-900">Today&apos;s limits</h2>
        {limits ? (
          <>
            <p className="text-small text-ink-700">
              Used <Money paise={limits.usedTodayPaise} whole className="font-semibold" /> of {formatINR(limits.dailyLimitPaise, { whole: true })}
            </p>
            <LimitBar used={limits.usedTodayPaise} total={limits.dailyLimitPaise} />
            <p className="text-small text-body-secondary">
              IMPS {formatINR(limits.impsMaxPaise, { whole: true })}/txn · RTGS from {formatINR(limits.rtgsMinPaise, { whole: true })} · NEFT no upper limit
            </p>
          </>
        ) : (
          <p className="text-small text-body-secondary">IMPS ₹5,00,000/txn · RTGS from ₹2,00,000 · NEFT no upper limit</p>
        )}
      </Card>
      <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">NEXUS will never call you to ask for this OTP.</p>
      <CallUsNote />
    </aside>
  );
}

export function LimitBar({ used, total }: { used: number; total: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, total)) * 100));
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-pill bg-canvas"
      role="progressbar"
      aria-label="Daily limit used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className={cn("h-full rounded-pill", pct > 85 ? "bg-warning" : "bg-royal-blue")} style={{ width: `${pct}%` }} />
    </div>
  );
}

function arrivalText(r: Receipt) {
  if (r.kind === "BILL") return `Your ${r.payeeName} bill is paid.`;
  if (r.kind === "CARD_BILL") return `Your ${r.payeeName} bill is paid. Your available credit goes up straight away.`;
  if (r.mode === "INTERNAL" || r.status === "SUCCESS") return `${r.payeeName} will receive it within seconds.`;
  return `${r.payeeName} will receive it usually within a minute (sandbox).`;
}

/** Success / processing / failed receipt (design: TRANSFER WIZARD · Done). */
export function ReceiptView({ receipt: initial, againHref, againLabel = "Make another payment" }: { receipt: Receipt; againHref?: string; againLabel?: string }) {
  const { refresh } = useBanking();
  const [receipt, setReceipt] = useState(initial);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setReceipt(initial), [initial]);

  // NEFT/RTGS settle in the background (~1 min sandbox): poll until terminal, then refresh balances + bell.
  const pending = receipt.status === "PROCESSING";
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    const t = setInterval(async () => {
      try {
        const r = await banking.payment(receipt.paymentId);
        if (stopped) return;
        if (r.status !== "PROCESSING") {
          stopped = true;
          clearInterval(t);
          setReceipt(r);
          void refresh();
        }
      } catch {
        // transient — try again on the next tick
      }
    }, 5000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [pending, receipt.paymentId, refresh]);

  const [downloading, setDownloading] = useState(false);
  const failed = receipt.status === "FAILED";
  const processing = receipt.status === "PROCESSING";
  const amount = formatINR(receipt.amountPaise);
  const headline = failed ? `${amount} didn’t go` : processing ? `${amount} is on its way` : `${amount} sent`;
  const Icon = failed ? XCircle : processing ? Clock : CheckCircle2;

  const share = async () => {
    const text = `NEXUS BANK payment of ${amount} to ${receipt.payeeName}. Reference ${receipt.reference}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "Payment receipt", text });
        return;
      }
      await navigator.clipboard.writeText(receipt.reference);
      setNote("Reference number copied.");
    } catch {
      setNote(`Reference number: ${receipt.reference}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="text-center space-y-2">
        <Icon className={cn("mx-auto h-14 w-14", failed ? "text-error" : processing ? "text-warning" : "text-success")} aria-hidden />
        <p className="text-display text-deep-navy" data-testid="receipt-headline">
          {headline}
        </p>
        {failed ? (
          <p className="text-body text-error" role="alert">
            {receipt.failureCode ? `${capitalise(failureText(receipt.failureCode))}. ` : ""}No money was taken.
          </p>
        ) : (
          <p className="text-body text-ink-700">{arrivalText(receipt)}</p>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 rounded-card border border-border p-4">
        <div>
          <dt className="text-small text-body-secondary">Reference no.</dt>
          <dd className="font-mono text-body text-ink-900 break-all" data-testid="receipt-reference">
            {receipt.reference}
          </dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">{receipt.mode === "INTERNAL" || receipt.mode === "BILLPAY" ? "UTR" : `${receipt.mode} UTR`}</dt>
          <dd className="font-mono text-body text-ink-900 break-all">{receipt.utr ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Date &amp; time</dt>
          <dd className="text-body text-ink-900">{formatDate(receipt.completedAt ?? receipt.createdAt, true)}</dd>
        </div>
        <div>
          <dt className="text-small text-body-secondary">Status</dt>
          <dd>
            <StatusPill status={receipt.status} />
          </dd>
        </div>
        {receipt.feePaise > 0 && (
          <div>
            <dt className="text-small text-body-secondary">Fee</dt>
            <dd className="text-body text-ink-900">{formatINR(receipt.feePaise)}</dd>
          </div>
        )}
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          loading={downloading}
          loadingText="Preparing PDF…"
          onClick={async () => {
            setDownloading(true);
            setNote(null);
            try {
              await banking.downloadReceipt(receipt.paymentId);
            } catch (e) {
              setNote(errorMessage(e));
            } finally {
              setDownloading(false);
            }
          }}
        >
          Download receipt
        </Button>
        <Button variant="secondary" onClick={share}>
          Share
        </Button>
        {againHref && (
          <Button asChild variant="secondary">
            <Link href={againHref}>{againLabel}</Link>
          </Button>
        )}
        <Button asChild>
          <Link href="/dashboard">Back to overview</Link>
        </Button>
      </div>
      {note && (
        <p className="text-small text-ink-700" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

export const FIRST_PAYMENT_WARNING =
  "First payment to a new person. Make sure you know them — NEXUS will never ask you to send money to “verify” your account.";

export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-control border border-warning/40 bg-[#FEF4E2] p-3 text-small text-ink-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Comfort-mode second confirmation above ₹50,000 (design system v2). */
export const COMFORT_CONFIRM_PAISE = 50_000_00;

export function ConfirmTwice({ checked, onChange, amountPaise }: { checked: boolean; onChange: (v: boolean) => void; amountPaise: number }) {
  return (
    <div className="flex items-start gap-3 rounded-control border border-warning/40 bg-[#FEF4E2] p-3">
      <input
        type="checkbox"
        id="confirm-large"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 accent-royal-blue"
      />
      <Label htmlFor="confirm-large" className="text-body text-ink-900">
        Yes, I want to send {formatINR(amountPaise)}. I have checked the name and amount.
      </Label>
    </div>
  );
}
