"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAdmin } from "@/components/admin/provider";
import { Initials, cx } from "@/components/admin/ui";

/**
 * Operations Console shell (TD module 06 §8): dark 240px grouped sidebar with
 * permission-filtered items and real count badges (ADR-0034), 56px top bar, full-width
 * content. Hiding items is convenience only; the API enforces every permission.
 */

export interface NavItem {
  label: string;
  href: string;
  any: string[];
  badge?: "kycPending" | "loanApplications" | "cardApplications";
}
export interface NavGroup { title: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Operations",
    items: [
      { label: "Dashboard", href: "/admin/dashboard", any: ["dashboard.view"] },
      { label: "Customers", href: "/admin/customers", any: ["customers.view"] },
      { label: "Accounts", href: "/admin/accounts", any: ["accounts.view"] },
      { label: "Transactions", href: "/admin/transactions", any: ["transactions.view"] },
      { label: "Cards", href: "/admin/cards", any: ["cards.view", "cards.approve"], badge: "cardApplications" },
      { label: "Loans", href: "/admin/loans", any: ["loans.view", "loans.approve"], badge: "loanApplications" },
      { label: "Deposits", href: "/admin/deposits", any: ["deposits.view"] },
    ],
  },
  { title: "Compliance", items: [{ label: "KYC & Compliance", href: "/admin/kyc", any: ["kyc.review"], badge: "kycPending" }] },
  {
    title: "Admin",
    items: [
      { label: "Audit Logs", href: "/admin/audit-log", any: ["audit.view"] },
      { label: "User & Role Management", href: "/admin/users", any: ["users.manage"] },
    ],
  },
];

export function visibleGroups(can: (...p: string[]) => boolean): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(...i.any)) })).filter((g) => g.items.length > 0);
}

function Logo() {
  return (
    <span className="flex items-center gap-2.5 px-2 pb-4 pt-1">
      <svg width="30" height="30" viewBox="0 0 56 56" aria-hidden="true">
        <rect width="56" height="56" rx="14" fill="#FFFFFF" />
        <path d="M17 38V18l22 20V18" fill="none" stroke="#101B35" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="39" cy="18" r="4" fill="#16B8A6" />
      </svg>
      <span className="flex flex-col">
        <b className="text-[14px] tracking-[0.08em] text-white">NEXUS BANK</b>
        <span className="text-[11px] text-admin-side-sub">Operations Console</span>
      </span>
    </span>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can, navCounts } = useAdmin();
  const pathname = usePathname();
  const groups = visibleGroups(can);
  return (
    <nav aria-label="Admin" className="flex h-full flex-col gap-0.5 overflow-y-auto bg-admin-ink px-3 py-4 text-admin-side-text">
      <Logo />
      {groups.map((g) => (
        <div key={g.title} className="flex flex-col gap-0.5">
          <div className="px-2.5 pb-1.5 pt-3.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-admin-side-group">{g.title}</div>
          {g.items.map((it) => {
            const on = pathname === it.href || pathname.startsWith(`${it.href}/`);
            const count = it.badge ? navCounts?.[it.badge] : null;
            return (
              <Link
                key={it.href}
                href={it.href}
                onClick={onNavigate}
                aria-current={on ? "page" : undefined}
                className={cx(
                  "flex h-9 items-center justify-between rounded-md px-2.5 text-[13px] no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white",
                  on ? "bg-admin-side-active font-semibold text-white" : "font-medium text-admin-side-text hover:bg-admin-side-active/60",
                )}
              >
                <span>{it.label}</span>
                {count !== null && count !== undefined && count > 0 ? (
                  <span aria-label={`${count} waiting`} className="rounded-full bg-admin-side-badge px-[7px] py-px text-[11px] font-bold text-white">{count}</span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function Header({ onMenu }: { onMenu: () => void }) {
  const { admin, can, signOut } = useAdmin();
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-admin-border bg-white px-6">
      <button type="button" aria-label="Open menu" onClick={onMenu} className="h-9 w-9 rounded-md border border-admin-border text-admin-ink lg:hidden">☰</button>
      {can("customers.view") ? (
        <form
          role="search"
          className="flex h-9 min-w-0 max-w-[480px] flex-1 items-center gap-2 rounded-lg border border-admin-border bg-admin-canvas px-2.5 focus-within:outline focus-within:outline-2 focus-within:outline-admin-blue"
          onSubmit={(e) => {
            e.preventDefault();
            if (q.trim()) router.push(`/admin/customers?q=${encodeURIComponent(q.trim())}`);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <input aria-label="Search customers" placeholder="Customer name, number, mobile, email" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-admin-ink outline-none placeholder:text-admin-muted" />
        </form>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        <Initials name={admin.name} />
        <div className="hidden flex-col leading-4 md:flex">
          <b className="text-[13px] font-semibold text-admin-ink">{admin.name}</b>
          <span className="text-[11px] text-admin-muted">{admin.role.name}</span>
        </div>
        <button type="button" onClick={signOut} className="text-[13px] font-semibold text-admin-blue underline underline-offset-4 hover:text-admin-blue-hover">Sign out</button>
      </div>
    </header>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  return (
    <div className="min-h-screen bg-admin-canvas font-sans leading-[1.4] tabular-nums text-admin-ink">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block">
        <Sidebar />
      </aside>
      {open ? (
        <div className="fixed inset-0 z-40 flex bg-[rgba(16,27,53,0.45)] lg:hidden" onClick={() => setOpen(false)}>
          <div className="h-full w-60" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
      <div className="flex min-h-screen min-w-0 flex-col lg:pl-60">
        <Header onMenu={() => setOpen(true)} />
        <main className="flex min-w-0 flex-col gap-4 px-6 pb-10 pt-5">
          <Suspense fallback={<div className="text-[13px] text-admin-muted">Loading…</div>}>{children}</Suspense>
        </main>
      </div>
    </div>
  );
}

/** The seeded Product Manager lands here (ADR-0034 §3). */
export function NoScreens() {
  const { admin, signOut } = useAdmin();
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-admin-border bg-white p-8 text-center">
      <h1 className="m-0 text-[18px] font-semibold text-admin-ink">Your role has no admin screens in this phase.</h1>
      <p className="m-0 mt-2 text-[13px] text-admin-muted">Signed in as {admin.name} ({admin.role.name}).</p>
      <button type="button" onClick={signOut} className="mt-5 h-10 rounded-lg bg-admin-blue px-4 text-[13px] font-semibold text-white hover:bg-admin-blue-hover">Sign out</button>
    </div>
  );
}
