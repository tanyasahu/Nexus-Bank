"use client";

import { BANNER_TEXT, SUPPORT_PHONE } from "@/lib/restriction";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useBanking } from "./banking-context";

/*
 * Customer app shell, per the owner's design canvas
 * (docs/source-design/project/): CustTop.dc.html (top bar), CustNav.dc.html
 * (sidebar), MobileDashboard.dc.html / MobileComfort.dc.html (phone header and
 * bottom tab bar), composed as in Dashboard.dc.html.
 */

export const BANK_PHONE = SUPPORT_PHONE;

type Tile = "navy" | "blue" | "teal" | "indigo" | "violet" | "green" | "coral" | "amber" | "sky" | "gold";

// CustNav `C` map: [fill, tint]. Fill = icon stroke + active accent; tint = tile + active row.
const TILE: Record<Tile, { fill: string; tint: string }> = {
  navy: { fill: "#101B35", tint: "#EEF1F7" },
  blue: { fill: "#315CF5", tint: "#EEF2FF" },
  teal: { fill: "#0FA394", tint: "#E3F6F3" },
  indigo: { fill: "#5B4CE0", tint: "#EFEDFD" },
  violet: { fill: "#9142D6", tint: "#F5ECFC" },
  green: { fill: "#1F9D57", tint: "#E6F6EC" },
  coral: { fill: "#E5604A", tint: "#FDEDEA" },
  amber: { fill: "#E08A00", tint: "#FEF4E2" },
  sky: { fill: "#0E8AD0", tint: "#E5F4FC" },
  gold: { fill: "#C27C00", tint: "#FEF6E4" },
};

// Icon paths are CustNav's own (24x24, stroked).
const P = {
  overview: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  accounts: "M3 10l9-6 9 6M5 10v9M19 10v9M9 10v9M15 10v9M3 21h18",
  transactions: "M7 7h13l-4-4M17 17H4l4 4",
  payments: "M5 12h14M13 6l6 6-6 6",
  cards: "M3 6h18v12H3zM3 10h18",
  loans: "M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6",
  deposits: "M4 7h16v13H4zM9 7V4h6v3M12 12v3",
  insurance: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z",
  investments: "M3 17l6-6 4 4 8-8M15 7h6v6",
  statements: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  beneficiaries: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-3.9 3.1-7 7-7s7 3.1 7 7M17 8v6M14 11h6",
  rewards: "M20 12v9H4v-9M2 7h20v5H2zM12 21V7",
  support: "M4 13v-1a8 8 0 0 1 16 0v1M4 13h3v6H4zM17 13h3v6h-3z",
  search: "M20 20l-4-4M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  more: "M4 6h16M4 12h16M4 18h16",
  home: "M3 11l9-7 9 7M5 10v10h14V10",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11",
};

function Icon({ d, size = 22, stroke = "currentColor", width = 2, className }: { d: string; size?: number; stroke?: string; width?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  );
}

const NAV: { href: string; label: string; d: string; tile: Tile }[] = [
  { href: "/dashboard", label: "Overview", d: P.overview, tile: "navy" },
  { href: "/accounts", label: "My Accounts", d: P.accounts, tile: "blue" },
  { href: "/transactions", label: "Transactions", d: P.transactions, tile: "blue" },
  { href: "/payments", label: "Payments & Transfers", d: P.payments, tile: "teal" },
  { href: "/cards", label: "Cards", d: P.cards, tile: "indigo" },
  { href: "/loans", label: "Loans", d: P.loans, tile: "violet" },
  { href: "/deposits", label: "Deposits", d: P.deposits, tile: "green" },
  { href: "/insurance", label: "Insurance", d: P.insurance, tile: "coral" },
  { href: "/investments", label: "Investments", d: P.investments, tile: "amber" },
  { href: "/statements", label: "Statements", d: P.statements, tile: "blue" },
  { href: "/beneficiaries", label: "Beneficiaries", d: P.beneficiaries, tile: "teal" },
  { href: "/rewards", label: "Rewards", d: P.rewards, tile: "gold" },
  { href: "/support", label: "Support", d: P.support, tile: "sky" },
];

// Extra destinations the top-bar search can jump to (client-side only, no backend search).
const SEARCH_EXTRA = [
  { href: "/alerts", label: "Alerts" },
  { href: "/support", label: "Help" },
  { href: "/profile", label: "Settings" },
  { href: "/profile", label: "Profile" },
  { href: "/payments/transfer", label: "Send money" },
  { href: "/payments/bills", label: "Pay bills" },
  { href: "/payments/upi", label: "UPI" },
];

// MobileDashboard tab bar: Home, Accounts, Pay, Cards, More.
const TABS = [
  { href: "/dashboard", label: "Home", d: P.overview },
  { href: "/accounts", label: "Accounts", d: P.accounts },
  { href: "/payments", label: "Pay", d: P.transactions },
  { href: "/cards", label: "Cards", d: P.cards },
];

// MobileComfort tab bar: only Home, History, Help.
const COMFORT_TABS = [
  { href: "/dashboard", label: "Home", d: P.home },
  { href: "/transactions", label: "History", d: P.transactions },
  { href: "/support", label: "Help", d: P.help },
];

const TIER_LABEL = { CLASSIC: "Classic", PRIVILEGE: "Privilege", WEALTH: "Wealth" } as const;

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function tel(n: string) {
  return `tel:${n.replace(/\s/g, "")}`;
}

/** CustTop logo: navy→blue gradient tile, white "N", amber dot. */
function LogoMark({ size = 36 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#101B35" />
          <stop offset="1" stopColor="#315CF5" />
        </linearGradient>
      </defs>
      <rect width="56" height="56" rx="14" fill={`url(#${id})`} />
      <path d="M17 38V18l22 20V18" fill="none" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="39" cy="18" r="4" fill="#F5A524" />
    </svg>
  );
}

/** Top-bar search: a client-side jump to shell destinations by label. */
function NavSearch({ className, autoFocus, onDone }: { className?: string; autoFocus?: boolean; onDone?: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const listId = useId();
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    const seen = new Set<string>();
    return [...NAV, ...SEARCH_EXTRA]
      .filter((n) => n.label.toLowerCase().includes(t))
      .filter((n) => (seen.has(n.label) ? false : (seen.add(n.label), true)))
      .slice(0, 6);
  }, [q]);

  function go(href: string) {
    setQ("");
    setOpen(false);
    onDone?.();
    router.push(href);
  }

  return (
    <form
      role="search"
      className={cn("relative", className)}
      onSubmit={(e) => {
        e.preventDefault();
        if (matches[0]) go(matches[0].href);
      }}
    >
      <div className="flex h-12 items-center gap-2.5 rounded-control border-[1.5px] border-border bg-canvas px-3.5 focus-within:border-royal-blue focus-within:shadow-focus">
        <Icon d={P.search} size={20} stroke="#3D4659" />
        <input
          type="search"
          aria-label="Search transactions, payees and services"
          placeholder="Search payments, people, services"
          className="min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none placeholder:text-[#5A6478] focus-visible:shadow-none focus-visible:outline-none"
          value={q}
          autoFocus={autoFocus}
          aria-controls={listId}
          aria-expanded={open && matches.length > 0}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => e.key === "Escape" && (setQ(""), setOpen(false), onDone?.())}
        />
      </div>
      {open && q.trim() && (
        <ul id={listId} className="absolute inset-x-0 top-[calc(100%+0.375rem)] z-40 overflow-hidden rounded-control border border-border bg-white py-1 shadow-e2">
          {matches.length === 0 ? (
            <li className="px-4 py-2.5 text-small text-slate-600">No matching page. Try “cards” or “loans”.</li>
          ) : (
            matches.map((m) => (
              <li key={m.label}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => go(m.href)} className="w-full px-4 py-2.5 text-left text-body text-ink-900 hover:bg-canvas">
                  {m.label}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </form>
  );
}

/** A / A+ text-size switch. Lives at the foot of the sidebar until the dashboard header gets its own. */
function ComfortSwitch({ className }: { className?: string }) {
  const { comfort, setComfort } = useBanking();
  return (
    <div className={cn("flex rounded-[14px] border-[1.5px] border-border bg-white p-1", className)} role="group" aria-label="Text size">
      <button
        type="button"
        onClick={() => void setComfort(false)}
        aria-pressed={!comfort}
        title="Standard view"
        className={cn("h-10 flex-1 rounded-[10px] px-3 text-small font-semibold", !comfort ? "bg-deep-navy text-white" : "text-ink-900 hover:bg-canvas")}
      >
        A
      </button>
      <button
        type="button"
        onClick={() => void setComfort(true)}
        aria-pressed={comfort}
        title="Comfort view — bigger text and buttons"
        className={cn("h-10 flex-1 rounded-[10px] px-3 text-h3 font-bold", comfort ? "bg-deep-navy text-white" : "text-ink-900 hover:bg-canvas")}
      >
        A+
      </button>
    </div>
  );
}

/** CustNav RM card: amber tint, amber avatar, dark full-width call button. */
function RmCard() {
  const { overview } = useBanking();
  const rm = overview.customer.rm;
  if (!rm) return null;
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-gold-border bg-gold-bg p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-pill bg-gold text-[0.9375rem] font-bold text-deep-navy">{rm.initials}</span>
        <div className="min-w-0">
          <span className="text-[0.875rem] leading-5 text-gold-ink">Your Relationship Manager</span>
          <div className="text-body font-bold text-ink-900">{rm.name}</div>
        </div>
      </div>
      <a href={tel(rm.phone)} className="flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-deep-navy px-3 text-[0.9375rem] font-semibold text-white hover:bg-[#1E2A4D]">
        <Icon d={P.phone} size={18} stroke="#FFFFFF" />
        Call {rm.name.split(" ")[0]}
      </a>
      <p className="text-[0.875rem] leading-5 text-gold-ink">Sandbox number — no call is placed.</p>
    </div>
  );
}

function SignOutButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex min-h-12 items-center gap-3 rounded-control px-2.5 text-body font-medium text-ink-900 hover:bg-status-failed-bg hover:text-status-failed-ink", className)}>
      <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-tile-navy-bg">
        <Icon d={P.logout} size={19} stroke="#101B35" />
      </span>
      Sign out
    </button>
  );
}

const TOOL = "relative flex h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-control px-3 text-[0.8125rem] font-semibold leading-4 text-ink-900 hover:bg-canvas";

export function CustomerShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { overview, comfort, setComfort } = useBanking();
  const [moreOpen, setMoreOpen] = useState(false);
  const [phoneSearch, setPhoneSearch] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const c = overview.customer;
  const initials = `${c.firstName[0] ?? ""}${c.lastName[0] ?? ""}`.toUpperCase();
  const unread = overview.unreadAlerts;
  const [hello, setHello] = useState("Hello");
  useEffect(() => setHello(greeting()), []);
  useEffect(() => setMoreOpen(false), [pathname]);

  async function signOut() {
    await api.auth.logout().catch(() => undefined);
    router.push("/login");
  }

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top bar (CustTop) — tablet and desktop */}
      <header className="sticky top-0 z-30 hidden border-b border-border bg-white md:block">
        <div className="flex min-h-18 items-center gap-5 px-6">
          <Link href="/dashboard" className="flex w-auto shrink-0 items-center gap-3 text-ink-900 xl:w-56">
            <LogoMark />
            <span className="text-lg font-bold tracking-[0.08em]">NEXUS BANK</span>
          </Link>
          <NavSearch className="min-w-0 max-w-[32.5rem] flex-1" />
          <nav aria-label="Account tools" className="ml-auto flex shrink-0 items-center gap-1">
            <Link href="/alerts" className={TOOL} aria-label={`Alerts, ${unread} unread`}>
              <Icon d={P.bell} width={1.9} />
              Alerts
              {unread > 0 && (
                <span className="absolute right-1.5 top-1 flex h-5 min-w-5 items-center justify-center rounded-[10px] bg-error px-1 text-xs font-bold text-white" aria-hidden>
                  {unread}
                </span>
              )}
            </Link>
            <Link href="/support" className={cn(TOOL, "hidden lg:flex")}>
              <Icon d={P.help} width={1.9} />
              Help
            </Link>
            <Link href="/profile" className={cn(TOOL, "hidden lg:flex")}>
              <Icon d={P.settings} width={1.9} />
              Settings
            </Link>
            {/* Comfort rule: "Call us" always visible. */}
            <a
              href={tel(BANK_PHONE)}
              aria-label={`Call us ${BANK_PHONE}`}
              className="mx-2 flex h-12 items-center gap-2 whitespace-nowrap rounded-control bg-module-payments-bg px-4 text-[0.9375rem] font-bold text-module-payments-ink hover:bg-[#CDEFEA]"
            >
              <Icon d={P.phone} size={20} stroke="#0A5C53" />
              <span className={cn(comfort ? "hidden 2xl:inline" : "hidden xl:inline")}>Call us {BANK_PHONE}</span>
              <span className={cn(comfort ? "2xl:hidden" : "xl:hidden")}>Call us</span>
            </a>
            <Link href="/profile" className="flex h-[3.25rem] items-center gap-2.5 rounded-control px-2 text-ink-900 hover:bg-canvas">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-pill bg-avatar text-[0.9375rem] font-bold text-white">{initials}</span>
              <span className={cn("flex-col text-body leading-5", comfort ? "hidden 2xl:flex" : "hidden lg:flex")}>
                <b className="font-semibold">
                  {c.firstName} {c.lastName}
                </b>
                <span className="text-[0.875rem] text-slate-600">{TIER_LABEL[c.tier]}</span>
              </span>
            </Link>
          </nav>
        </div>
      </header>

      {/* Phone header (MobileDashboard / MobileComfort) */}
      <header className="sticky top-0 z-30 bg-canvas/95 px-4 pb-2 pt-5 backdrop-blur md:hidden">
        {comfort ? (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="block text-[1.125rem] text-slate-600">{hello}</span>
              <div className="truncate text-[1.625rem] font-bold leading-tight">{c.firstName}</div>
            </div>
            <button
              type="button"
              onClick={() => void setComfort(false)}
              aria-pressed={true}
              title="Comfort view is on — tap for standard view"
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-pill bg-gold px-3 text-[0.9375rem] font-bold text-deep-navy"
            >
              <span className="text-[1.125rem]">A+</span>Comfort
            </button>
          </div>
        ) : phoneSearch ? (
          <NavSearch autoFocus onDone={() => setPhoneSearch(false)} />
        ) : (
          <div className="flex items-center justify-between gap-3">
            <Link href="/profile" className="flex min-w-0 items-center gap-2.5 text-ink-900">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-pill bg-royal-blue text-[0.875rem] font-semibold text-white">{initials}</span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[0.875rem] text-slate-600">{hello}</span>
                <b className="truncate text-body font-semibold leading-5">
                  {c.firstName} {c.lastName}
                </b>
              </span>
            </Link>
            <div className="flex shrink-0 gap-1">
              <button type="button" aria-label="Search" onClick={() => setPhoneSearch(true)} className="flex h-11 w-11 items-center justify-center rounded-control bg-white">
                <Icon d={P.search} size={20} stroke="#2B3550" width={1.8} />
              </button>
              <Link href="/alerts" aria-label={`Alerts, ${unread} unread`} className="relative flex h-11 w-11 items-center justify-center rounded-control bg-white">
                <Icon d={P.bell} size={20} stroke="#2B3550" width={1.8} />
                {unread > 0 && <span className="absolute right-2.5 top-[9px] h-2 w-2 rounded-pill border-2 border-white bg-error box-content" aria-hidden />}
              </Link>
            </div>
          </div>
        )}
      </header>

      <div className="flex">
        {/* Sidebar (CustNav) — desktop */}
        <aside className="hidden w-[15.5rem] shrink-0 border-r border-border bg-white lg:block">
          <nav aria-label="Main" className="flex flex-col gap-1 px-3 py-5">
            {NAV.map(({ href, label, d, tile }) => {
              const on = isActive(pathname, href);
              const t = TILE[tile];
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={on ? "page" : undefined}
                  className={cn("flex min-h-12 items-center gap-3 rounded-control px-2.5 text-body text-ink-900", on ? "font-bold" : "font-medium hover:bg-canvas")}
                  style={on ? { background: t.tint, boxShadow: `inset 4px 0 0 ${t.fill}` } : undefined}
                >
                  <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px]" style={{ background: t.tint }}>
                    <Icon d={d} size={19} stroke={t.fill} />
                  </span>
                  {label}
                </Link>
              );
            })}
            <div className="mt-4">
              <RmCard />
            </div>
            <ComfortSwitch className="mt-4" />
            <SignOutButton onClick={signOut} className="mt-2" />
          </nav>
        </aside>

        <main className={cn("min-w-0 flex-1 px-4 pt-4 md:px-8 md:pt-7 lg:pb-14", comfort ? "pb-32" : "pb-28")}>
          {c.restriction && (
            <div
              role="status"
              data-testid="restriction-banner"
              className={cn("mb-5 rounded-card border border-warning/40 bg-[#FEF4E2] p-4 font-semibold text-ink-900", comfort ? "text-[1.25rem] leading-snug" : "text-body")}
            >
              {BANNER_TEXT[c.restriction]}
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Phone / tablet bottom tab bar — fixed to the viewport bottom */}
      {comfort ? (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid h-[5.75rem] grid-cols-3 gap-2 border-t border-border bg-white px-2.5 pb-3.5 pt-2 lg:hidden" style={{ paddingBottom: "max(0.875rem, env(safe-area-inset-bottom))" }}>
          {COMFORT_TABS.map(({ href, label, d }) => {
            const on = isActive(pathname, href);
            return (
              <Link key={label} href={href} aria-current={on ? "page" : undefined} className={cn("flex flex-col items-center justify-center gap-1 rounded-card text-[0.833rem]", on ? "bg-module-accounts-bg font-bold text-module-accounts-ink" : "font-semibold text-ink-900")}>
                <Icon d={d} size={26} width={on ? 2.2 : 2} />
                {label}
              </Link>
            );
          })}
        </nav>
      ) : (
        <>
          <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid h-[4.75rem] grid-cols-5 border-t border-border bg-white pb-2 lg:hidden">
            {TABS.map(({ href, label, d }) => {
              const on = isActive(pathname, href);
              return (
                <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cn("flex flex-col items-center justify-center gap-1 text-[0.8125rem]", on ? "font-semibold text-royal-blue-ink" : "font-medium text-slate-600")}>
                  <Icon d={d} size={22} width={on ? 2 : 1.8} />
                  {label}
                </Link>
              );
            })}
            <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} className={cn("flex flex-col items-center justify-center gap-1 text-[0.8125rem]", moreOpen ? "font-semibold text-royal-blue-ink" : "font-medium text-slate-600")}>
              <Icon d={P.more} size={22} width={1.8} />
              More
            </button>
          </nav>
          {moreOpen && (
            <div ref={moreRef} className="fixed inset-x-0 bottom-[4.75rem] z-20 max-h-[70vh] overflow-y-auto rounded-t-modal border-t border-border bg-white p-4 shadow-e2 lg:hidden">
              <div className="grid grid-cols-3 gap-2">
                {NAV.filter((n) => !TABS.some((t) => t.href === n.href)).map(({ href, label, d, tile }) => (
                  <Link key={href} href={href} onClick={() => setMoreOpen(false)} className="flex flex-col items-center gap-1.5 rounded-control p-2 text-center text-[0.875rem] font-medium text-ink-900 hover:bg-canvas">
                    <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px]" style={{ background: TILE[tile].tint }}>
                      <Icon d={d} size={19} stroke={TILE[tile].fill} />
                    </span>
                    {label}
                  </Link>
                ))}
                <Link href="/profile" onClick={() => setMoreOpen(false)} className="flex flex-col items-center gap-1.5 rounded-control p-2 text-center text-[0.875rem] font-medium text-ink-900 hover:bg-canvas">
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-tile-navy-bg">
                    <Icon d={P.settings} size={19} stroke="#101B35" />
                  </span>
                  Settings
                </Link>
                <button type="button" onClick={() => void setComfort(true)} className="flex flex-col items-center gap-1.5 rounded-control p-2 text-center text-[0.875rem] font-medium text-ink-900 hover:bg-canvas">
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-gold text-[0.9375rem] font-bold text-deep-navy">A+</span>
                  Comfort view
                </button>
                <button type="button" onClick={signOut} className="flex flex-col items-center gap-1.5 rounded-control p-2 text-center text-[0.875rem] font-medium text-status-failed-ink hover:bg-canvas">
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-status-failed-bg">
                    <Icon d={P.logout} size={19} stroke="#C8312F" />
                  </span>
                  Sign out
                </button>
              </div>
              <a href={tel(BANK_PHONE)} className="mt-3 flex h-12 items-center justify-center gap-2 rounded-control bg-module-payments-bg text-[0.9375rem] font-bold text-module-payments-ink">
                <Icon d={P.phone} size={20} stroke="#0A5C53" />
                Call us {BANK_PHONE}
              </a>
              <div className="mt-3">
                <RmCard />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
