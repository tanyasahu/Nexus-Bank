"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

const STEPS = [
  { n: 1, label: "Personal information" },
  { n: 2, label: "Address verification" },
  { n: 3, label: "Identity documents" },
  { n: 4, label: "Nominee details" },
  { n: 5, label: "Review & submit" },
  { n: 6, label: "Account created" },
];

export function KycShell({
  currentStep,
  children,
}: {
  currentStep: number;
  children: React.ReactNode;
}) {
  const percent = Math.round(((currentStep - 1) / (STEPS.length - 1)) * 100);

  return (
    <div className="min-h-screen bg-canvas">
      <header className="h-16 border-b border-border bg-white flex items-center justify-between px-6">
        <span className="text-h3 text-deep-navy font-semibold">NEXUS BANK</span>
        <span className="text-small text-slate-600">Saved automatically · Need help?</span>
      </header>
      <div className="flex">
        <aside className="hidden md:block w-64 shrink-0 border-r border-border bg-white min-h-[calc(100vh-4rem)] p-6">
          <p className="text-overline text-slate-400 mb-3">KYC ONBOARDING · {percent}%</p>
          <nav className="space-y-1">
            {STEPS.map((s) => (
              <Link
                key={s.n}
                href={`/onboarding/kyc/${s.n}`}
                className={cn(
                  "flex items-center gap-2 rounded-control px-3 py-2 text-small",
                  s.n === currentStep
                    ? "bg-canvas text-royal-blue font-medium"
                    : s.n < currentStep
                    ? "text-slate-600"
                    : "text-slate-400"
                )}
              >
                <span>{s.n}</span>
                <span>{s.label}</span>
              </Link>
            ))}
          </nav>
        </aside>
        <main className="flex-1 p-6 md:p-10">
          <div className="max-w-xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}

export { STEPS as KYC_STEPS };
