"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * "SIGN UP & ACCESS" sidebar nav, matching ui-reference.txt p.12. "Mobile
 * OTP · error" and "Reset password" are listed there as nav entries for
 * reachability/state-reference, not as separate always-visible top-level
 * routes with unique content beyond what /register and /reset-password
 * already render.
 */
const NAV_ITEMS = [
  { label: "Registration", href: "/register" },
  { label: "Email verification", href: "/onboarding/status" },
  { label: "Mobile OTP", href: "/onboarding/status" },
  { label: "Forgot password", href: "/forgot-password" },
  { label: "Reset password", href: "/reset-password" },
];

export function SignUpShell({
  children,
  savedAutomatically,
}: {
  children: React.ReactNode;
  savedAutomatically?: boolean;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-canvas">
      <header className="h-16 border-b border-border bg-white flex items-center justify-between px-6">
        <span className="text-h3 text-deep-navy font-semibold">NEXUS BANK</span>
        {savedAutomatically && (
          <span className="text-small text-slate-600">Saved automatically · Need help?</span>
        )}
      </header>
      <div className="flex">
        <aside className="hidden md:block w-60 shrink-0 border-r border-border bg-white min-h-[calc(100vh-4rem)] p-6">
          <p className="text-overline text-slate-400 mb-3">SIGN UP &amp; ACCESS</p>
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className={cn(
                  "block rounded-control px-3 py-2 text-small",
                  pathname === item.href
                    ? "bg-canvas text-royal-blue font-medium"
                    : "text-slate-600 hover:bg-canvas"
                )}
              >
                {item.label}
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
