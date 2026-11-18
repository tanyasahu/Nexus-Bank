"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NexusMark } from "./ui";
import { useStoredComfort } from "./comfort";

/**
 * Onboarding frame from Onboarding.dc.html: 64px header, a card sidebar
 * with the "Sign up & access" and "KYC onboarding · N%" groups, and a
 * 600px main card. On narrow screens the form card comes first and the
 * sidebar follows it, so the task is visible without scrolling.
 */

const ACCESS = [
  { label: "Registration", href: "/register" },
  { label: "Email verification", href: "/onboarding/verify-email" },
  { label: "Mobile OTP", href: "/onboarding/verify-mobile" },
  { label: "Forgot password", href: "/forgot-password" },
  { label: "Reset password", href: "/reset-password" },
];

export const KYC_STEPS = [
  { n: 1, label: "Personal information" },
  { n: 2, label: "Address verification" },
  { n: 3, label: "Identity documents" },
  { n: 4, label: "Nominee details" },
  { n: 5, label: "Review & submit" },
  { n: 6, label: "Account created" },
];

const rowBase =
  "flex min-h-[2.5rem] items-center gap-2.5 rounded-[8px] px-2.5 text-[0.875rem] text-left no-underline transition-colors";
const groupLabel = "px-2 pb-2 text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-slate-600";

export function OnboardingShell({
  children,
  kycStep,
  saveLabel = "Saved automatically",
  wide = false,
}: {
  children: React.ReactNode;
  /** 1..6 when on a KYC step; drives the progress bar and step marks. */
  kycStep?: number;
  /** Header save state; pass null to hide. */
  saveLabel?: string | null;
  /** Status page uses a wider card. */
  wide?: boolean;
}) {
  const pathname = usePathname();
  useStoredComfort(); // apply a saved A+ choice from the sign-in screen
  const pct = kycStep ? Math.round(((kycStep - 1) / (KYC_STEPS.length - 1)) * 100) : 0;

  return (
    <div className="min-h-screen bg-canvas text-ink-900">
      <header className="flex h-16 items-center gap-3 border-b border-border bg-white px-4 sm:px-6">
        <NexusMark />
        <b className="font-bold tracking-[0.08em]">NEXUS BANK</b>
        <span className="ml-2 hidden text-[0.875rem] text-slate-600 md:inline">Open a savings account</span>
        <span className="ml-auto text-[0.8125rem] text-slate-600">
          {saveLabel && (
            <span className="hidden sm:inline" aria-live="polite">
              {saveLabel} ·{" "}
            </span>
          )}
          <Link href="/support" className="font-semibold text-royal-blue-ink no-underline hover:underline">
            Need help?
          </Link>
        </span>
      </header>

      <div className="mx-auto flex max-w-[1180px] flex-wrap items-start gap-8 px-4 pb-16 pt-8 sm:px-6">
        <aside
          aria-label="Onboarding steps"
          className="order-2 flex flex-[1_1_260px] flex-col gap-1 rounded-card border border-border bg-white p-5 lg:order-1"
        >
          <span className={groupLabel}>Sign up &amp; access</span>
          <nav aria-label="Sign up and access" className="flex flex-col gap-1">
            {ACCESS.map((s) => {
              const on = !kycStep && pathname === s.href;
              return (
                <Link
                  key={s.href}
                  href={s.href}
                  aria-current={on ? "step" : undefined}
                  className={cn(
                    rowBase,
                    on ? "bg-[#EEF2FF] font-semibold text-royal-blue-ink" : "font-medium text-ink-700 hover:bg-canvas"
                  )}
                >
                  {s.label}
                </Link>
              );
            })}
          </nav>

          <span className={cn(groupLabel, "pt-4")}>KYC onboarding · {pct}%</span>
          <div
            role="progressbar"
            aria-label="KYC onboarding progress"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mx-2 mb-2 h-1.5 overflow-hidden rounded-pill bg-[#E3E8F2]"
          >
            <div className="h-full bg-teal" style={{ width: `${pct}%` }} />
          </div>
          <nav aria-label="KYC steps" className="flex flex-col gap-1">
            {KYC_STEPS.map((s) => {
              const on = s.n === kycStep;
              const done = !!kycStep && s.n < kycStep;
              return (
                <Link
                  key={s.n}
                  href={`/onboarding/kyc/${s.n}`}
                  aria-current={on ? "step" : undefined}
                  className={cn(
                    rowBase,
                    on ? "bg-[#EEF2FF] font-semibold text-royal-blue-ink" : "font-medium text-ink-700 hover:bg-canvas"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-[1.375rem] w-[1.375rem] flex-none items-center justify-center rounded-full border-[1.5px] text-[0.6875rem] font-bold",
                      done
                        ? "border-success bg-success text-white"
                        : on
                        ? "border-royal-blue bg-royal-blue text-white"
                        : "border-[#CBD3E1] bg-white text-slate-600"
                    )}
                  >
                    {done ? "✓" : s.n}
                  </span>
                  {s.label}
                  {done && <span className="sr-only">(done)</span>}
                </Link>
              );
            })}
          </nav>
        </aside>

        <main className="order-1 flex min-w-0 flex-[999_1_560px] justify-center lg:order-2">
          <div
            className={cn(
              "flex w-full flex-col gap-5 rounded-card border border-border bg-white p-5 sm:p-9",
              wide ? "max-w-[720px]" : "max-w-[600px]"
            )}
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
