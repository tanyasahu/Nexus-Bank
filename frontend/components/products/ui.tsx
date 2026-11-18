"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, Info, Lock, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import { formatDate, formatINR, newIdempotencyKey } from "@/lib/money";
import {
  products,
  type ApplicationStatus,
  type ApplicationSummary,
  type CardStatus,
  type CardSummary,
  type DepositStatus,
  type InstalmentStatus,
  type ProductActionCreated,
  type ProductActionResult,
} from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { OtpStep } from "@/components/banking/ui";
import { errorMessage } from "@/components/payments/shared";

// ------------------------------------------------------------------ formatting

/** Cards only ever show the last four digits (ADR-0019 §2). */
export const maskPan = (last4: string) => `•••• •••• •••• ${last4}`;

/** Loan / deposit numbers in list views follow Module 02 masking (TD §1). */
export const maskNumber = (n: string) => `XXXX XXXX ${n.slice(-4)}`;

export const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/** "2026-11-20" → "20 Nov". Date-only fields are IST business dates. */
export const shortDate = (d: string) =>
  new Date(d.length === 10 ? `${d}T00:00:00+05:30` : d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });

/** "2026-11-20" → "20 Nov 2026". */
export const longDate = (d: string) => formatDate(d.length === 10 ? `${d}T00:00:00+05:30` : d);

/** Design-style big amounts: ₹40 L, ₹10 Cr, ₹1.5 Cr. */
export function lakhCrore(paise: number): string {
  const r = paise / 100;
  if (r >= 1_00_00_000) return `₹${+(r / 1_00_00_000).toFixed(2)} Cr`;
  if (r >= 1_00_000) return `₹${+(r / 1_00_000).toFixed(2)} L`;
  return formatINR(paise, { whole: true });
}

export function applicationAmount(a: ApplicationSummary): string {
  if (a.type === "CREDIT_CARD") return a.approvedLimitPaise !== null ? `Limit ${formatINR(a.approvedLimitPaise, { whole: true })}` : "Credit card";
  return a.amountPaise !== null ? formatINR(a.amountPaise, { whole: true }) : "—";
}

export const ACCOUNT_TYPE_LABEL: Record<string, string> = { SAVINGS: "Savings", CURRENT: "Current", SALARY: "Salary" };

export const EMPLOYMENT_OPTIONS = [
  ["SALARIED", "Salaried"],
  ["SELF_EMPLOYED", "Self-employed"],
  ["STUDENT", "Student"],
  ["OTHER", "Other"],
] as const;

// ------------------------------------------------------------------ status wording (always with words; plain in comfort)

type Tone = "success" | "pending" | "failed" | "neutral" | "info";

export function TonePill({ tone, label, testId }: { tone: Tone; label: string; testId?: string }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "failed" ? XCircle : tone === "pending" ? Clock : tone === "info" ? Lock : Info;
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-small font-medium whitespace-nowrap",
        tone === "success" && "bg-[#E6F4EE] text-success",
        tone === "pending" && "bg-[#FDF3E3] text-warning",
        tone === "failed" && "bg-[#FBE9E8] text-error",
        tone === "info" && "bg-module-cards-bg text-module-cards-ink",
        tone === "neutral" && "bg-canvas text-ink-700",
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </span>
  );
}

export function cardStatusText(s: CardStatus, comfort: boolean): { label: string; tone: Tone } {
  if (s === "ACTIVE") return { label: comfort ? "Ready to use" : "Active", tone: "success" };
  if (s === "LOCKED") return { label: "Locked by you", tone: "info" };
  return { label: comfort ? "Blocked — can’t be used" : "Blocked", tone: "failed" };
}

export function applicationStatusText(s: ApplicationStatus, comfort: boolean): { label: string; tone: Tone } {
  switch (s) {
    case "SUBMITTED":
      return { label: comfort ? "We have your application" : "Submitted", tone: "pending" };
    case "UNDER_REVIEW":
      return { label: comfort ? "We’re checking it" : "Under review", tone: "pending" };
    case "APPROVED":
      return { label: "Approved", tone: "success" };
    case "DISBURSED":
      return { label: comfort ? "Money sent to your account" : "Disbursed", tone: "success" };
    default:
      return { label: comfort ? "Not approved" : "Declined", tone: "failed" };
  }
}

export const TIMELINE_LABEL: Record<ApplicationStatus, string> = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  DECLINED: "Declined",
  DISBURSED: "Disbursed",
};

export function instalmentStatusText(s: InstalmentStatus | "FORFEITED", comfort: boolean): { label: string; tone: Tone } {
  switch (s) {
    case "PAID":
      return { label: "Paid", tone: "success" };
    case "OVERDUE":
      return { label: comfort ? "Not taken yet — we’ll try again" : "Overdue", tone: "failed" };
    case "CANCELLED":
      return { label: comfort ? "Not needed (loan closed)" : "Cancelled", tone: "neutral" };
    case "FORFEITED":
      return { label: comfort ? "Missed" : "Forfeited", tone: "neutral" };
    default:
      return { label: comfort ? "Coming up" : "Scheduled", tone: "neutral" };
  }
}

export function depositStatusText(s: DepositStatus, comfort: boolean): { label: string; tone: Tone } {
  if (s === "ACTIVE") return { label: comfort ? "Growing" : "Active", tone: "success" };
  if (s === "MATURED") return { label: comfort ? "Paid out at maturity" : "Matured", tone: "neutral" };
  return { label: "Closed early", tone: "neutral" };
}

/** Plain text for a ProductAction failureCode (confirm returned status FAILED). */
export function actionFailureText(code: string | null): string {
  switch (code) {
    case "OTP_FAILED":
      return "Too many wrong codes. Nothing was done — please start again.";
    case "INSUFFICIENT_FUNDS":
      return "There isn’t enough money in the account. Nothing was taken.";
    case "INVALID_STATE":
      return "This can’t be done any more because its status has changed. Nothing was taken.";
    case "NOT_ELIGIBLE":
      return "The offer isn’t available any more. Nothing was done.";
    case "TAX_SAVER_FY_CAP":
      return "This would go over the ₹1,50,000 Tax Saver limit for this financial year. Nothing was taken.";
    case "ACCOUNT_NOT_ELIGIBLE":
      return "This account can’t be used for that. Nothing was taken.";
    case "ACCOUNT_CLOSED":
      return "That account is closed, so this can’t be done. Nothing was taken.";
    case "PREMATURE_NOT_ALLOWED":
      return "This deposit can’t be closed early. Nothing was taken.";
    case "AMOUNT_OUT_OF_RANGE":
      return "That amount is outside what is allowed. Nothing was taken.";
    case "TENURE_OUT_OF_RANGE":
      return "That length of time isn’t allowed for this product. Nothing was taken.";
    case "AMOUNT_TOO_LOW":
      return "That amount is too small. Nothing was taken.";
    case "AMOUNT_TOO_HIGH":
      return "That amount is too large. Nothing was taken.";
    case "INSTALMENT_STEP":
      return "The amount must be in the steps allowed for this product. Nothing was taken.";
    case "PAYOUT_NOT_ALLOWED":
      return "That payout choice isn’t available for this deposit. Nothing was done.";
    case "CARD_EXISTS":
      return "You already have this kind of card. Nothing was done.";
    default:
      return code ? `It didn’t go through (${code.replace(/_/g, " ").toLowerCase()}). Nothing was taken.` : "It didn’t go through. Nothing was taken.";
  }
}

// ------------------------------------------------------------------ layout pieces

export type RouteTab = { label: string; href: string | null; active: boolean; hint?: string };

/** The design's tab bar, as links (tabs are routes so they can be deep-linked — TD §11). */
export function RouteTabs({ tabs, label }: { tabs: RouteTab[]; label: string }) {
  return (
    <nav aria-label={label} className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="inline-flex items-center gap-1 rounded-control bg-canvas p-1">
        {tabs.map((t) => (
          <li key={t.label}>
            {t.href ? (
              <Link
                href={t.href}
                aria-current={t.active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center whitespace-nowrap rounded-control px-4 py-2 text-small font-medium",
                  t.active ? "bg-white text-ink-900 shadow-e0" : "text-slate-600 hover:text-ink-900",
                )}
              >
                {t.label}
              </Link>
            ) : (
              <span aria-disabled="true" title={t.hint} className="inline-flex min-h-9 items-center whitespace-nowrap rounded-control px-4 py-2 text-small font-medium text-slate-400">
                {t.label}
              </span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SandboxBadge({ children = "Sandbox" }: { children?: React.ReactNode }) {
  return <span className="inline-flex items-center rounded-badge bg-[#FEF4E2] px-2 py-0.5 text-overline uppercase text-module-investments-ink">{children}</span>;
}

export function StatTile({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 rounded-card border border-border bg-white p-4" data-testid={testId}>
      <p className="text-small text-body-secondary">{label}</p>
      <p className="mt-1 text-h2 font-semibold text-ink-900 break-words">{children}</p>
    </div>
  );
}

export function ProgressBar({ value, label, tone = "royal" }: { value: number; label: string; tone?: "royal" | "loans" | "deposits" }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="h-2 w-full overflow-hidden rounded-pill bg-canvas" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
      <div
        className={cn("h-full rounded-pill", tone === "loans" ? "bg-module-loans" : tone === "deposits" ? "bg-module-deposits" : "bg-royal-blue")}
        style={{ width: `${v}%` }}
      />
    </div>
  );
}

export function LoadState({ error, loading, onRetry, what }: { error: string | null; loading: boolean; onRetry?: () => void; what: string }) {
  if (error)
    return (
      <div role="alert" className="rounded-control border border-error/30 bg-[#FBE9E8] p-3 text-small text-error">
        {error}{" "}
        {onRetry && (
          <button type="button" className="font-semibold underline" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  if (loading)
    return (
      <p role="status" className="text-small text-body-secondary">
        Loading {what}…
      </p>
    );
  return null;
}

/** Fetch-on-mount with retry. Errors are shown as text, never hidden. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fnRef.current());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, setData, error, loading, reload: load };
}

// ------------------------------------------------------------------ card visual

const CARD_BG: Record<string, string> = {
  SIGNATURE_CREDIT: "bg-deep-navy",
  PLATINUM_DEBIT: "bg-module-cards",
  BUSINESS_DEBIT: "bg-module-cards-ink",
};

/** Design tile: "NEXUS PLATINUM · DEBIT · •••• •••• •••• 4417 · AARAV KAPOOR · VALID THRU 11/29 · NETWORK". */
export function CardFace({ card, className }: { card: Pick<CardSummary, "product" | "productName" | "kind" | "panLast4" | "holderName" | "expiry" | "network" | "status">; className?: string }) {
  const brand = `NEXUS ${card.productName.replace(/\s*(Debit|Credit)\s*Card$/i, "").toUpperCase()}`;
  return (
    <div
      className={cn(
        "relative flex min-h-[11rem] w-full min-w-0 flex-col justify-between overflow-hidden rounded-card p-5 text-white shadow-e2",
        CARD_BG[card.product] ?? "bg-deep-navy",
        card.status === "BLOCKED" && "opacity-60 grayscale",
        className,
      )}
      aria-label={`${card.productName} ending ${card.panLast4}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-small font-semibold tracking-wide break-words">{brand}</span>
        <span className="rounded-badge bg-white/15 px-2 py-0.5 text-overline">{card.kind}</span>
      </div>
      <p className="font-mono text-h3 tracking-[0.12em] tabular" data-testid="card-number">
        {maskPan(card.panLast4)}
      </p>
      <div className="flex items-end justify-between gap-3 text-overline">
        <div className="min-w-0">
          <p className="truncate text-small font-semibold">{card.holderName}</p>
          <p className="opacity-80">VALID THRU {card.expiry}</p>
        </div>
        <div className="text-right">
          <p className="opacity-80">NETWORK</p>
          <p className="text-small font-semibold">{card.network}</p>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ ProductAction OTP flow (TD §4.3)

/**
 * create → OTP → confirm for a ProductAction. One idempotency key per
 * reviewed action, reused on retries and double clicks; reset() for a
 * genuinely new action. A confirm that returns status FAILED is final: the
 * customer starts again (ADR-0025 §2).
 */
export function useProductAction<R>() {
  const { refresh } = useBanking();
  const keyRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const [created, setCreated] = useState<ProductActionCreated | null>(null);
  const [outcome, setOutcome] = useState<ProductActionResult<R> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    keyRef.current = null;
    setCreated(null);
    setOutcome(null);
    setError(null);
  };

  const create = async (fn: (idempotencyKey: string) => Promise<ProductActionCreated>): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    keyRef.current ??= newIdempotencyKey();
    setSubmitting(true);
    setError(null);
    try {
      setCreated(await fn(keyRef.current));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const confirm = async (otp: string, extra: { newPin?: string; confirmPin?: string } = {}) => {
    if (!created || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const r = await products.confirmAction<R>(created.actionId, { otp, ...extra });
      setOutcome(r);
      void refresh();
    } catch (e) {
      // OTP_INVALID (attempts left), OTP_EXPIRED, PIN_INVALID, PIN_MISMATCH: stay on the step.
      setError(otpErrorText(e));
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const resend = async () => {
    if (!created) return;
    setError(null);
    try {
      const c = await products.resendActionOtp(created.actionId);
      setCreated({ ...created, ...c });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return { created, outcome, submitting, error, setError, create, confirm, resend, reset };
}

function otpErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    const left = (e.body as { attemptsLeft?: unknown } | undefined)?.attemptsLeft;
    if (e.code === "OTP_INVALID" && typeof left === "number") return `That code isn’t right. ${left} ${left === 1 ? "try" : "tries"} left.`;
    if (e.code === "OTP_EXPIRED") return "That code has expired. Ask for a new one.";
  }
  return errorMessage(e);
}

/** OTP step for product actions — the Module 02 OtpStep with product wording. */
export function ProductOtp({
  action,
  submitLabel,
}: {
  action: {
    created: ProductActionCreated | null;
    submitting: boolean;
    error: string | null;
    confirm: (otp: string) => Promise<void>;
    resend: () => Promise<void>;
  };
  submitLabel: string;
}) {
  if (!action.created) return null;
  return (
    <div className="space-y-4">
      <h2 className="text-h2 text-ink-900">Enter your one-time password</h2>
      <OtpStep
        devOtp={action.created.devOtp}
        expiresAt={action.created.otpExpiresAt}
        onSubmit={(otp) => void action.confirm(otp)}
        onResend={() => void action.resend()}
        submitting={action.submitting}
        error={action.error}
        submitLabel={submitLabel}
      />
    </div>
  );
}

/** Failed outcome of a ProductAction confirm. */
export function ActionFailed({ code, onRestart, restartLabel = "Start again" }: { code: string | null; onRestart: () => void; restartLabel?: string }) {
  return (
    <div className="space-y-4 text-center" data-testid="action-failed">
      <XCircle className="mx-auto h-14 w-14 text-error" aria-hidden />
      <p className="text-h2 text-deep-navy">It didn’t go through</p>
      <p role="alert" className="text-body text-error">
        {actionFailureText(code)}
      </p>
      <button type="button" className="text-body font-semibold text-royal-blue underline" onClick={onRestart}>
        {restartLabel}
      </button>
    </div>
  );
}
