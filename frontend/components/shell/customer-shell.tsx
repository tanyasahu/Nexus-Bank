"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeftRight,
  Bell,
  CreditCard,
  FileText,
  Gift,
  HandCoins,
  HelpCircle,
  Home,
  LayoutGrid,
  LifeBuoy,
  ListOrdered,
  LogOut,
  PiggyBank,
  Phone,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useBanking } from "./banking-context";

export const BANK_PHONE = "1800 266 0055";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: Home },
  { href: "/accounts", label: "My Accounts", icon: Wallet },
  { href: "/transactions", label: "Transactions", icon: ListOrdered },
  { href: "/payments", label: "Payments & Transfers", icon: ArrowLeftRight },
  { href: "/cards", label: "Cards", icon: CreditCard },
  { href: "/loans", label: "Loans", icon: HandCoins },
  { href: "/deposits", label: "Deposits", icon: PiggyBank },
  { href: "/insurance", label: "Insurance", icon: ShieldCheck },
  { href: "/investments", label: "Investments", icon: TrendingUp },
  { href: "/statements", label: "Statements", icon: FileText },
  { href: "/beneficiaries", label: "Beneficiaries", icon: Users },
  { href: "/rewards", label: "Rewards", icon: Gift },
  { href: "/support", label: "Support", icon: LifeBuoy },
];

// Mobile bottom tab bar from the design: Home, Accounts, Pay, Cards, More.
const TABS = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/accounts", label: "Accounts", icon: Wallet },
  { href: "/payments", label: "Pay", icon: ArrowLeftRight },
  { href: "/cards", label: "Cards", icon: CreditCard },
];

const TIER_LABEL = { CLASSIC: "Classic", PRIVILEGE: "Privilege", WEALTH: "Wealth" } as const;

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function RmCard() {
  const { overview } = useBanking();
  const rm = overview.customer.rm;
  if (!rm) return null;
  return (
    <div className="rounded-card bg-canvas border border-border p-3 space-y-2">
      <p className="text-overline uppercase text-slate-600">Your Relationship Manager</p>
      <div className="flex items-center gap-2">
        <span className="h-9 w-9 rounded-pill bg-module-accounts-bg text-module-accounts-ink flex items-center justify-center text-small font-semibold">
          {rm.initials}
        </span>
        <span className="text-small font-medium text-ink-900">{rm.name}</span>
      </div>
      <a href={`tel:${rm.phone.replace(/\s/g, "")}`} className="flex items-center gap-1 text-small text-royal-blue font-medium">
        <Phone className="h-4 w-4" aria-hidden /> Call {rm.name.split(" ")[0]}
      </a>
      <p className="text-overline text-slate-600 font-normal">Sandbox number — no call is placed.</p>
    </div>
  );
}

export function CustomerShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { overview, comfort, setComfort } = useBanking();
  const [moreOpen, setMoreOpen] = useState(false);
  const c = overview.customer;
  const initials = `${c.firstName[0] ?? ""}${c.lastName[0] ?? ""}`.toUpperCase();

  async function signOut() {
    await api.auth.logout().catch(() => undefined);
    router.push("/login");
  }

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-border">
        <div className="flex items-center justify-between gap-3 px-4 md:px-6 h-16">
          <Link href="/dashboard" className="text-h3 font-bold text-deep-navy tracking-tight">
            NEXUS BANK
          </Link>
          <div className="flex items-center gap-1 md:gap-3">
            <div className="hidden sm:flex items-center rounded-pill border border-border p-0.5" role="group" aria-label="Text size">
              <button
                onClick={() => void setComfort(false)}
                aria-pressed={!comfort}
                className={cn("px-3 py-1 rounded-pill text-small", !comfort ? "bg-deep-navy text-white" : "text-ink-700")}
                title="Standard view"
              >
                A
              </button>
              <button
                onClick={() => void setComfort(true)}
                aria-pressed={comfort}
                className={cn("px-3 py-1 rounded-pill text-small font-semibold", comfort ? "bg-deep-navy text-white" : "text-ink-700")}
                title="Comfort view — bigger text and buttons"
              >
                A+
              </button>
            </div>
            <Link href="/alerts" className="relative flex items-center gap-1 px-2 py-2 text-small text-ink-700 hover:text-royal-blue" aria-label={`Alerts, ${overview.unreadAlerts} unread`}>
              <span className="relative">
                <Bell className="h-5 w-5" aria-hidden />
                {overview.unreadAlerts > 0 && (
                  <span className="absolute -top-2.5 -right-2.5 min-w-[1.25rem] h-5 px-1 rounded-pill bg-error text-white text-overline flex items-center justify-center">
                    {overview.unreadAlerts}
                  </span>
                )}
              </span>
              <span className="hidden lg:inline lg:ml-2">Alerts</span>
            </Link>
            <Link href="/support" className="hidden md:flex items-center gap-1 px-2 py-2 text-small text-ink-700 hover:text-royal-blue">
              <HelpCircle className="h-5 w-5" aria-hidden /> <span className="hidden lg:inline">Help</span>
            </Link>
            <Link href="/profile" className="hidden md:flex items-center gap-1 px-2 py-2 text-small text-ink-700 hover:text-royal-blue">
              <Settings className="h-5 w-5" aria-hidden /> <span className="hidden lg:inline">Settings</span>
            </Link>
            {/* Comfort rule: "Call us" on every screen — icon-only on small widths. */}
            <a
              href={`tel:${BANK_PHONE.replace(/\s/g, "")}`}
              aria-label={`Call us ${BANK_PHONE}`}
              className={cn("items-center gap-1 px-2 py-2 text-small text-ink-700 hover:text-royal-blue", comfort ? "flex" : "hidden xl:flex")}
            >
              <Phone className="h-5 w-5 xl:h-4 xl:w-4" aria-hidden />
              <span className={comfort ? "hidden md:inline" : undefined}>Call us {BANK_PHONE}</span>
            </a>
            <Link href="/profile" className="flex items-center gap-2 pl-2">
              <span className="h-9 w-9 rounded-pill bg-deep-navy text-white flex items-center justify-center text-small font-semibold">
                {initials}
              </span>
              <span className="hidden md:flex flex-col leading-tight">
                <span className="text-small font-medium text-ink-900">
                  {c.firstName} {c.lastName}
                </span>
                <span className="text-overline text-gold font-semibold">{TIER_LABEL[c.tier]}</span>
              </span>
            </Link>
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Sidebar (desktop) */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between border-r border-border bg-white min-h-[calc(100vh-4rem)] sticky top-16 self-start">
          <nav className="p-3 space-y-0.5" aria-label="Main">
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-3 rounded-control px-3 py-2 text-small font-medium",
                  isActive(pathname, href) ? "bg-module-accounts-bg text-module-accounts-ink" : "text-ink-700 hover:bg-canvas",
                )}
                aria-current={isActive(pathname, href) ? "page" : undefined}
              >
                <Icon className="h-5 w-5" aria-hidden />
                {label}
              </Link>
            ))}
          </nav>
          <div className="p-3 space-y-3">
            <RmCard />
            <button onClick={signOut} className="flex items-center gap-2 px-3 text-small text-slate-600 hover:text-error">
              <LogOut className="h-4 w-4" aria-hidden /> Sign out
            </button>
          </div>
        </aside>

        <main className="flex-1 min-w-0 px-4 md:px-8 py-6 pb-28 lg:pb-10">{children}</main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-border grid grid-cols-5" aria-label="Main">
        {TABS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={cn("flex flex-col items-center gap-0.5 py-2 min-h-[3.5rem] text-overline", isActive(pathname, href) ? "text-royal-blue" : "text-ink-700")}
            aria-current={isActive(pathname, href) ? "page" : undefined}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </Link>
        ))}
        <button
          onClick={() => setMoreOpen((o) => !o)}
          className={cn("flex flex-col items-center gap-0.5 py-2 min-h-[3.5rem] text-overline", moreOpen ? "text-royal-blue" : "text-ink-700")}
          aria-expanded={moreOpen}
        >
          <LayoutGrid className="h-5 w-5" aria-hidden />
          More
        </button>
      </nav>
      {moreOpen && (
        <div className="lg:hidden fixed inset-x-0 bottom-[3.5rem] z-20 bg-white border-t border-border shadow-e2 p-4 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-3 gap-2">
            {NAV.filter((n) => !TABS.some((t) => t.href === n.href)).map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} onClick={() => setMoreOpen(false)} className="flex flex-col items-center gap-1 rounded-control p-3 text-small text-ink-700 hover:bg-canvas text-center">
                <Icon className="h-5 w-5" aria-hidden />
                {label}
              </Link>
            ))}
            <Link href="/profile" onClick={() => setMoreOpen(false)} className="flex flex-col items-center gap-1 rounded-control p-3 text-small text-ink-700 hover:bg-canvas">
              <Settings className="h-5 w-5" aria-hidden /> Settings
            </Link>
            <button onClick={() => void setComfort(!comfort)} className="flex flex-col items-center gap-1 rounded-control p-3 text-small text-ink-700 hover:bg-canvas">
              <span className="font-semibold">A+</span> {comfort ? "Standard view" : "Comfort view"}
            </button>
            <button onClick={signOut} className="flex flex-col items-center gap-1 rounded-control p-3 text-small text-error hover:bg-canvas">
              <LogOut className="h-5 w-5" aria-hidden /> Sign out
            </button>
          </div>
          <div className="mt-3">
            <RmCard />
          </div>
        </div>
      )}
    </div>
  );
}

