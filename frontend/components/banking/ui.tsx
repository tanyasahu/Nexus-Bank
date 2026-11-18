"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Phone, XCircle, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCompact, formatINR } from "@/lib/money";
import { statusText, type ActivityStatus, type PaymentStatus } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { BANK_PHONE } from "@/components/shell/customer-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Amount that respects the "Hide amounts" toggle. */
export function Money({ paise, sign, whole, className }: { paise: number; sign?: boolean; whole?: boolean; className?: string }) {
  const { hideAmounts } = useBanking();
  return <span className={cn("tabular", className)}>{formatINR(paise, { sign, whole, hide: hideAmounts })}</span>;
}

/** Status always with words (design system v2 §7: Done green, In progress blue, Didn’t go through red), never colour alone. Plain phrases in comfort mode. */
export function StatusPill({ status }: { status: ActivityStatus | PaymentStatus }) {
  const { comfort } = useBanking();
  const { label, tone } = statusText(status, comfort);
  const Icon = tone === "success" ? CheckCircle2 : tone === "failed" ? XCircle : tone === "pending" ? Clock : RotateCcw;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-small font-semibold whitespace-nowrap",
        tone === "success" && "bg-status-done-bg text-status-done-ink [&>svg]:text-status-done",
        tone === "pending" && "bg-status-progress-bg text-status-progress-ink [&>svg]:text-status-progress",
        tone === "failed" && "bg-status-failed-bg text-status-failed-ink [&>svg]:text-status-failed",
        tone === "neutral" && "bg-status-info-bg text-status-info-ink [&>svg]:text-status-info",
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span data-testid="status-pill">{label}</span>
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-6">
      <div className="min-w-0">
        <h1 className="text-h1 text-deep-navy break-words">{title}</h1>
        {subtitle && <p className="text-small text-body-secondary mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Comfort rule: "Call us" on every money screen. Shown always — harmless in standard view. */
export function CallUsNote({ text = "Not sure? Call us before you send" }: { text?: string }) {
  return (
    <a href={`tel:${BANK_PHONE.replace(/\s/g, "")}`} className="flex items-center gap-2 rounded-card border border-border bg-white p-3 text-small text-ink-700 hover:bg-module-payments-bg">
      <Phone className="h-4 w-4 text-module-payments-ink" aria-hidden />
      <span>
        {text} · <span className="font-bold text-module-payments-ink">{BANK_PHONE}</span>
      </span>
    </a>
  );
}

/** Money in vs money out, grouped bars (dashboard). Plain SVG, no chart library. */
export function InOutChart({ data }: { data: { label: string; inPaise: number; outPaise: number }[] }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.inPaise, d.outPaise]));
  const w = 520;
  const h = 180;
  const group = w / Math.max(1, data.length);
  const bar = Math.min(18, group / 3);
  return (
    <svg viewBox={`0 0 ${w} ${h + 24}`} className="w-full h-auto" role="img" aria-label="Money in versus money out by month">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={0} x2={w} y1={h - f * h} y2={h - f * h} stroke="#EEF1F7" />
          <text x={0} y={h - f * h - 4} fontSize={11} fill="#3D4659">
            {formatCompact(max * f)}
          </text>
        </g>
      ))}
      {data.map((d, i) => {
        const x = i * group + group / 2;
        const ih = (d.inPaise / max) * (h - 16);
        const oh = (d.outPaise / max) * (h - 16);
        return (
          <g key={d.label}>
            <rect x={x - bar - 2} y={h - ih} width={bar} height={ih} rx={3} fill="#16B8A6">
              <title>{`${d.label} in: ${formatINR(d.inPaise, { whole: true })}`}</title>
            </rect>
            <rect x={x + 2} y={h - oh} width={bar} height={oh} rx={3} fill="#315CF5">
              <title>{`${d.label} out: ${formatINR(d.outPaise, { whole: true })}`}</title>
            </rect>
            <text x={x} y={h + 18} fontSize={12} textAnchor="middle" fill="#3D4659">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Balance over time (account details). */
export function BalanceLineChart({ points }: { points: { date: string; balancePaise: number }[] }) {
  if (points.length < 2) return <p className="text-small text-slate-600">Not enough history yet.</p>;
  const w = 560;
  const h = 180;
  const values = points.map((p) => p.balancePaise);
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - ((v - min) / (max - min || 1)) * (h - 10) - 5;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.balancePaise).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h + 22}`} className="w-full h-auto" role="img" aria-label="Balance history">
      <defs>
        <linearGradient id="bal" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#315CF5" stopOpacity={0.18} />
          <stop offset="100%" stopColor="#315CF5" stopOpacity={0} />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((f) => {
        const v = min + (max - min) * f;
        return (
          <g key={f}>
            <line x1={0} x2={w} y1={y(v)} y2={y(v)} stroke="#EEF1F7" />
            <text x={2} y={y(v) - 4} fontSize={11} fill="#3D4659">
              {formatCompact(v)}
            </text>
          </g>
        );
      })}
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#bal)" />
      <path d={line} fill="none" stroke="#315CF5" strokeWidth={2.5} />
      {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((i) => (
        <text key={i} x={x(i)} y={h + 18} fontSize={11} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fill="#3D4659">
          {new Date(points[i].date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
        </text>
      ))}
    </svg>
  );
}

/**
 * Sandbox OTP step (ADR-0015 §3). The code is shown because no SMS is sent
 * (SOW §7) — clearly labelled. Calm-OTP rule in comfort mode: offer more time.
 */
export function OtpStep({
  devOtp,
  expiresAt,
  onSubmit,
  onResend,
  submitting,
  error,
  submitLabel = "Confirm and pay",
}: {
  devOtp: string | null;
  expiresAt: string | null;
  onSubmit: (otp: string) => void;
  onResend: () => void;
  submitting: boolean;
  error: string | null;
  submitLabel?: string;
}) {
  const { comfort } = useBanking();
  const [otp, setOtp] = useState("");
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [expiresAt]);

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(otp);
      }}
    >
      <div className="rounded-control bg-gold-bg border border-gold-border p-3 text-small text-ink-900">
        <strong>Sandbox:</strong> no SMS is sent. Your one-time password is shown here instead.
        {devOtp && (
          <p className="mt-2 font-mono text-h2 tracking-[0.3em]" data-testid="dev-payment-otp">
            {devOtp}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="payment-otp">One-time password</Label>
        <Input
          id="payment-otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
        />
        <p className="text-small text-body-secondary">
          {left > 0 ? `Code valid for ${mm}:${ss}` : "Code expired — ask for a new one."} NEXUS will never call you to ask for this OTP.
        </p>
      </div>
      {error && (
        <p className="text-small text-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" loading={submitting} loadingText="Checking…" disabled={otp.length !== 6}>
        {submitLabel}
      </Button>
      <Button type="button" variant="ghost" onClick={onResend}>
        {comfort ? "Need more time? Send a new code" : "Resend code"}
      </Button>
    </form>
  );
}

/** Placeholder for a nav item whose module is not built yet (ADR-0018). */
export function ComingLater({ title, module = "a later module" }: { title: string; module?: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="rounded-card border border-dashed border-border bg-white p-10 text-center space-y-2">
        <p className="text-h3 text-ink-900">Coming in {module}</p>
        <p className="text-small text-body-secondary">
          {title} will be added in the next part of the demo. Your accounts, payments and transfers are available now.
        </p>
      </div>
    </div>
  );
}

/** Services outside this phase of the demo (ADR-0018 reduced Phase 1 scope). */
export const NOT_IN_DEMO = "This service isn’t available in the demo yet.";

export function NotInThisPhase({ title }: { title: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="rounded-card border border-dashed border-border bg-white p-10 text-center space-y-2">
        <p className="text-h3 text-ink-900">{NOT_IN_DEMO}</p>
        <p className="text-small text-body-secondary">Your accounts, payments and transfers are available now.</p>
      </div>
    </div>
  );
}
