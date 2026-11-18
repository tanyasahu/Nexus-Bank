"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { NexusMark } from "@/components/onboarding/ui";
import { TextSizeToggle, useStoredComfort } from "@/components/onboarding/comfort";

/**
 * Sign in, split panel as in Login.dc.html: brand panel (headline, trust
 * rows, "Stay safe" box) and the sign-in card with the A/A+ text-size
 * toggle and language picker above it. The language picker is visual only
 * in Phase 1 (English UI). The error banner shows a tries count only if the
 * backend returns one; today it returns a generic 401, so the copy is generic.
 */

const TRUST = [
  { d: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5", text: "Bank-grade encryption on every screen" },
  { d: "M7 2h10v20H7zM11 18h2", text: "A code on your phone for new devices" },
  {
    d: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
    text: "Real people on call, 24 hours a day",
  },
];

const field =
  "h-[3.5rem] w-full rounded-[12px] border-[1.5px] bg-white px-4 text-[1.0625rem] font-medium text-ink-900 focus-within:border-royal-blue focus-within:shadow-focus";

export default function LoginPage() {
  const router = useRouter();
  const [comfort, setComfort] = useStoredComfort();
  const [customerIdOrMobile, setCustomerIdOrMobile] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberId, setRememberId] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; tries?: number } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const session = await api.auth.login({ customerIdOrMobile, password });
      if (rememberId && typeof window !== "undefined") {
        window.localStorage.setItem("nexus_remembered_customer_id", customerIdOrMobile);
      }
      // Activated customers go to banking; others to their onboarding status (ADR-0003).
      router.push(session.activated ? "/dashboard" : "/onboarding/status");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const tries = (err.body as { remainingAttempts?: number } | undefined)?.remainingAttempts;
        setError({ message: "The Customer ID or password doesn't match.", tries: typeof tries === "number" ? tries : undefined });
      } else {
        setError({ message: err instanceof ApiError ? err.message : "Something went wrong. Try again." });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-wrap bg-canvas text-ink-900">
      <aside className="relative flex flex-[1_1_460px] flex-col justify-between gap-12 overflow-hidden bg-[linear-gradient(150deg,#101B35_0%,#1E3A8A_60%,#315CF5_100%)] px-6 py-10 text-white sm:px-14 sm:py-12">
        <svg width="520" height="520" viewBox="0 0 520 520" aria-hidden="true" className="pointer-events-none absolute -bottom-40 -right-44">
          <circle cx="260" cy="260" r="200" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="70" />
          <circle cx="260" cy="260" r="80" fill="none" stroke="rgba(245,165,36,0.4)" strokeWidth="16" />
        </svg>
        <div className="relative flex items-center gap-3">
          <NexusMark size={44} inverted />
          <span className="text-[1.375rem] font-bold tracking-[0.08em]">NEXUS BANK</span>
        </div>
        <div className="relative flex max-w-[480px] flex-col gap-[1.375rem]">
          <p className="m-0 text-[2rem] font-bold leading-[2.5rem] tracking-[-0.02em] sm:text-[2.625rem] sm:leading-[3.25rem]">
            Banking that&apos;s easy to read and easy to trust.
          </p>
          <p className="m-0 text-[1.1875rem] leading-[1.875rem] text-[#D6DDF0]">
            Check your balance, send money and pay bills safely, all in one place.
          </p>
          <ul className="m-0 mt-1.5 flex list-none flex-col gap-3.5 p-0">
            {TRUST.map((t) => (
              <li key={t.text} className="flex items-center gap-3.5 text-[1.0625rem]">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[12px] bg-white/[0.12]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#9DE6DC" strokeWidth="2" aria-hidden="true">
                    <path d={t.d} />
                  </svg>
                </span>
                {t.text}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative rounded-[14px] border border-[rgba(245,165,36,0.45)] bg-[rgba(245,165,36,0.18)] px-4 py-3.5 text-body">
          <b>Stay safe:</b> NEXUS BANK will never ask for your PIN, OTP or password by phone, SMS or email.
        </div>
      </aside>

      <main className="flex min-w-0 flex-[999_1_560px] flex-col items-center justify-center gap-4 px-4 py-10 sm:px-6">
        <div className="flex w-full max-w-[500px] flex-wrap justify-end gap-2">
          <TextSizeToggle on={comfort} onChange={setComfort} />
          <select
            aria-label="Language"
            defaultValue="English"
            className="h-[2.875rem] rounded-[12px] border-[1.5px] border-border bg-white px-3 text-body font-semibold text-ink-900"
          >
            <option>English</option>
            <option>हिन्दी</option>
            <option>தமிழ்</option>
            <option>मराठी</option>
          </select>
        </div>

        <div className="flex w-full max-w-[500px] flex-col gap-[1.375rem] rounded-[24px] border border-border bg-white p-6 shadow-[0_12px_40px_rgba(16,27,53,0.08)] sm:p-10">
          <div className="flex flex-col gap-2">
            <h1 className="m-0 text-[1.75rem] font-bold leading-[2.25rem]">Sign in</h1>
            <p className="m-0 text-body text-slate-600">
              New to NEXUS?{" "}
              <Link href="/register" className="font-bold text-royal-blue-ink no-underline hover:underline">
                Open an account
              </Link>
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex gap-3 rounded-[14px] border border-[#F5C2C1] bg-[#FDECEC] px-4 py-3.5 text-body leading-[1.5] text-[#8F1F1D]"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#C8312F" strokeWidth="2" aria-hidden="true" className="flex-none">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v5M12 16h.01" />
              </svg>
              <span>
                {error.message}
                {error.tries !== undefined && (
                  <>
                    {" "}
                    You have <b>{error.tries} more {error.tries === 1 ? "try" : "tries"}</b>.
                  </>
                )}{" "}
                <Link href="/forgot-password" className="font-bold text-[#8F1F1D] underline">
                  Reset password
                </Link>
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-[1.375rem]" noValidate={false}>
            <div className="flex flex-col gap-2">
              <label htmlFor="customerIdOrMobile" className="text-body font-semibold">
                Customer ID or mobile number
              </label>
              <input
                id="customerIdOrMobile"
                required
                autoComplete="username"
                value={customerIdOrMobile}
                onChange={(e) => setCustomerIdOrMobile(e.target.value)}
                className={cn(field, "border-border-strong outline-none")}
              />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="password" className="text-body font-semibold">
                Password
              </label>
              <div className={cn(field, "flex items-center gap-2 pr-1.5", error ? "border-error" : "border-border-strong")}>
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  aria-invalid={error ? true : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="min-w-0 flex-1 border-0 bg-transparent outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="flex h-11 items-center gap-1.5 rounded-[10px] bg-canvas px-3 text-[0.9375rem] font-semibold text-ink-900"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#101B35" strokeWidth="1.8" aria-hidden="true">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <Link href="/forgot-password" className="self-end text-body font-bold text-royal-blue-ink no-underline hover:underline">
                Forgot password?
              </Link>
            </div>

            <div className="flex items-center gap-3 text-body">
              <input
                id="rememberId"
                type="checkbox"
                checked={rememberId}
                onChange={(e) => setRememberId(e.target.checked)}
                className="h-[1.375rem] w-[1.375rem] flex-none accent-royal-blue"
              />
              <label htmlFor="rememberId">Remember my Customer ID</label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[3.5rem] rounded-[14px] bg-royal-blue text-[1.0625rem] font-bold text-white shadow-[0_8px_20px_rgba(49,92,245,0.3)] hover:bg-royal-blue-ink disabled:opacity-70"
            >
              {submitting ? "Signing in…" : "Continue"}
            </button>
          </form>

          <nav aria-label="Help and policies" className="flex flex-wrap justify-center gap-5 border-t border-divider pt-[1.125rem] text-[0.9375rem]">
            <Link href="/support" className="font-semibold text-slate-600">
              Safety tips
            </Link>
            <a href="tel:18002660055" className="font-semibold text-slate-600">
              Help · 1800 266 0055
            </a>
            <Link href="/support" className="font-semibold text-slate-600">
              Privacy
            </Link>
          </nav>
        </div>
      </main>
    </div>
  );
}
