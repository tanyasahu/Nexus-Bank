"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Banknote, Eye, EyeOff, FileText, Landmark, Phone, Receipt, UserPlus, Wallet } from "lucide-react";
import { banking, type Insights, type Overview } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useBanking } from "@/components/shell/banking-context";
import { BANK_PHONE } from "@/components/shell/customer-shell";
import { CallUsNote, InOutChart, Money, StatusPill } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { rate, TYPE_LABEL } from "@/components/banking/activity-list";
import { ProductWidgets } from "@/components/products/dashboard-widgets";

function greeting() {
  const h = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Insights months may be "2026-06" or a date; show "Jun". */
function monthLabel(m: string) {
  const d = new Date(/^\d{4}-\d{2}$/.test(m) ? `${m}-01T00:00:00` : m);
  return isNaN(d.getTime()) ? m : d.toLocaleDateString("en-IN", { month: "short" });
}

const QUICK = [
  { href: "/payments/transfer", label: "Send money", icon: ArrowLeftRight },
  { href: "/payments/bills", label: "Pay bills", icon: Receipt },
  { href: "/beneficiaries", label: "Add a person", icon: UserPlus },
  { href: "/statements", label: "Get statement", icon: FileText },
  { href: "/loans", label: "Apply for loan", icon: Banknote },
  { href: "/deposits/new", label: "Open a deposit", icon: Landmark },
];

export default function DashboardPage() {
  const { overview, comfort } = useBanking();
  return (
    <div className="space-y-6">
      <ComfortOffer />
      {comfort ? <ComfortHome overview={overview} /> : <StandardHome overview={overview} />}
      <CallUsNote text="Questions about your money? Call us" />
    </div>
  );
}

function ComfortOffer() {
  const { overview, comfort, setComfort, refresh } = useBanking();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const c = overview.customer;
  if (comfort || c.comfortPrompted || c.age === null || c.age < 60) return null;

  const act = async (choice: "yes" | "no") => {
    setBusy(choice);
    setError(null);
    try {
      if (choice === "yes") await setComfort(true);
      else {
        await banking.setPreferences({ comfortPrompted: true });
        await refresh();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your choice. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="comfort-offer" className="rounded-card border border-royal-blue/30 bg-white p-5 shadow-e1 flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
      <div>
        <h2 id="comfort-offer" className="text-h3 text-ink-900">Switch to comfort view — bigger text and buttons</h2>
        <p className="text-small text-body-secondary mt-1">
          Just four large actions, plain language and a “Call us” button on every money screen. You can change this any time in Profile › Accessibility.
        </p>
        {error && <p role="alert" className="text-small text-error mt-2">{error}</p>}
      </div>
      <div className="flex gap-2 shrink-0">
        <Button onClick={() => act("yes")} loading={busy === "yes"} loadingText="Switching…" disabled={busy !== null}>Yes, switch</Button>
        <Button variant="secondary" onClick={() => act("no")} loading={busy === "no"} loadingText="Saving…" disabled={busy !== null}>Not now</Button>
      </div>
    </section>
  );
}

function HideToggle() {
  const { hideAmounts, setHideAmounts } = useBanking();
  return (
    <button
      type="button"
      aria-pressed={hideAmounts}
      onClick={() => setHideAmounts(!hideAmounts)}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-pill border border-border bg-white px-3 py-1.5 text-small font-medium text-ink-700"
    >
      {hideAmounts ? <Eye className="h-4 w-4" aria-hidden /> : <EyeOff className="h-4 w-4" aria-hidden />}
      {hideAmounts ? "Show amounts" : "Hide amounts"}
    </button>
  );
}

function StandardHome({ overview }: { overview: Overview }) {
  const { customer, totals, accounts, recent } = overview;
  const active = accounts.filter((a) => a.status === "ACTIVE");
  const available = active.reduce((s, a) => s + a.availablePaise, 0);
  const onHold = active.reduce((s, a) => s + a.holdPaise, 0);
  const change = totals.changeThisMonthPaise;
  const now = new Date();
  const monthStart = `1 ${now.toLocaleDateString("en-IN", { month: "short", timeZone: "Asia/Kolkata" })}`;

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-h1 text-deep-navy break-words">{greeting()}, {customer.firstName}</h1>
          <p className="text-small text-body-secondary mt-1">
            {now.toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })} · All amounts in ₹
          </p>
        </div>
        <HideToggle />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section aria-labelledby="total-bal" className="rounded-card bg-hero text-white p-6 shadow-e2 lg:col-span-1">
          <p id="total-bal" className="text-small opacity-90">Total balance · {active.length} {active.length === 1 ? "account" : "accounts"}</p>
          <p className="text-display font-semibold mt-2 break-words"><Money paise={totals.totalBalancePaise} /></p>
          <p className="text-small mt-2">
            <Money paise={change} sign /> {change >= 0 ? "more" : "less"} than {monthStart}
          </p>
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-1 text-small opacity-90">
            <span>Available <Money paise={available} /></span>
            <span>On hold <Money paise={onHold} /></span>
          </div>
          <p className="text-small opacity-75 mt-1">Updated {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })} today</p>
        </section>

        <div className="lg:col-span-2 flex gap-4 overflow-x-auto pb-1 snap-x sm:grid sm:grid-cols-2 sm:overflow-visible">
          {active.map((a) => (
            <article key={a.id} className="snap-start min-w-[16rem] sm:min-w-0 rounded-card border border-border bg-white p-5 shadow-e1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-h3 text-ink-900">{TYPE_LABEL[a.type]} Account</h2>
                <span className="rounded-badge bg-[#E6F4EE] px-2 py-0.5 text-small font-medium text-success">Active</span>
              </div>
              <p className="text-small text-body-secondary mt-1 font-mono">{a.accountNumberMasked}</p>
              <p className="text-small text-body-secondary">{a.ifsc}</p>
              <p className="text-h2 font-semibold text-ink-900 mt-3"><Money paise={a.balancePaise} /></p>
              <p className="text-small text-body-secondary mt-1">
                {a.overdraftLimitPaise > 0 ? (
                  <>Overdraft <Money paise={a.overdraftLimitPaise} whole /> · {a.balancePaise >= 0 ? "unused" : "in use"}</>
                ) : (
                  <>Interest {rate(a.interestRateBps)} p.a.</>
                )}
              </p>
              <Link href={`/accounts/${a.id}`} className="mt-auto pt-4 text-small font-semibold text-royal-blue hover:underline">
                View account ›
              </Link>
            </article>
          ))}
        </div>
      </div>

      <nav aria-label="Quick actions" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {QUICK.map(({ href, label, icon: Icon }, i) => (
          <Link
            key={href}
            href={href}
            className={cn(
              "flex flex-col items-center gap-2 rounded-card border border-border bg-white p-4 text-center text-small font-medium text-ink-900 shadow-e1 hover:border-royal-blue",
              i >= 4 && "hidden sm:flex",
            )}
          >
            <Icon className="h-6 w-6 text-royal-blue" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>

      <InsightsPanels />

      <div className="grid gap-4 lg:grid-cols-3">
        <section aria-labelledby="recent" className="min-w-0 rounded-card border border-border bg-white p-5 shadow-e1 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 id="recent" className="text-h3 text-ink-900">Recent transactions</h2>
            <Link href="/transactions" className="text-small font-semibold text-royal-blue hover:underline">See all</Link>
          </div>
          {recent.length === 0 ? (
            <p className="text-small text-body-secondary mt-4">No transactions yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {recent.slice(0, 6).map((t) => (
                <li key={t.id} className="py-3 flex items-center gap-3">
                  <span aria-hidden className="h-10 w-10 shrink-0 rounded-full bg-canvas text-small font-semibold text-ink-700 flex items-center justify-center">
                    {t.description.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-body font-medium text-ink-900 truncate">{t.description}</p>
                    <p className="text-small text-body-secondary truncate">{formatDate(t.date).slice(0, 6)} · {t.narration}</p>
                  </div>
                  <div className="hidden sm:block"><StatusPill status={t.status} /></div>
                  <p className={cn("text-body font-semibold whitespace-nowrap", t.amountPaise > 0 ? "text-success" : "text-ink-900", t.status === "FAILED" && "line-through text-body-secondary")}>
                    <Money paise={t.amountPaise} sign whole />
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <ComingUp overview={overview} />
      </div>

      <ProductWidgets />
    </>
  );
}

function InsightsPanels() {
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    banking.insights(6).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : "Could not load insights."));
  }, []);

  if (error) return <p role="alert" className="text-small text-error">{error}</p>;
  if (!data) return <p role="status" className="text-small text-body-secondary">Loading insights…</p>;

  const chart = data.monthly.map((m) => ({ label: monthLabel(m.month), inPaise: m.inPaise, outPaise: m.outPaise }));
  const last = data.monthly.length >= 2 ? data.monthly[data.monthly.length - 2] : data.monthly[0];
  const lastName = last ? new Date(/^\d{4}-\d{2}$/.test(last.month) ? `${last.month}-01T00:00:00` : last.month).toLocaleDateString("en-IN", { month: "long" }) : "";
  const curName = new Date().toLocaleDateString("en-IN", { month: "long", timeZone: "Asia/Kolkata" });
  const catMonth = last ? monthLabel(last.month) : "";

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section aria-labelledby="inout" className="rounded-card border border-border bg-white p-5 shadow-e1 lg:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="inout" className="text-h3 text-ink-900">Money in vs money out</h2>
            <p className="text-small text-body-secondary">Last 6 months · {curName} so far</p>
          </div>
          <div className="text-small flex gap-4 text-ink-700" aria-hidden>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-teal" />Money in</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-royal-blue" />Money out</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-6 my-4">
          <div>
            <p className="text-small text-body-secondary">You saved</p>
            <p className="text-h3 text-ink-900">{data.savedPercent}% · <Money paise={data.savedPaise} whole /></p>
          </div>
          {last && (
            <>
              <div><p className="text-small text-body-secondary">{lastName} in</p><p className="text-h3 text-ink-900"><Money paise={last.inPaise} whole /></p></div>
              <div><p className="text-small text-body-secondary">{lastName} out</p><p className="text-h3 text-ink-900"><Money paise={last.outPaise} whole /></p></div>
            </>
          )}
        </div>
        {chart.length ? <InOutChart data={chart} /> : <p className="text-small text-body-secondary">No activity yet.</p>}
        <table className="sr-only">
          <caption>Money in and out by month</caption>
          <thead><tr><th scope="col">Month</th><th scope="col">In</th><th scope="col">Out</th></tr></thead>
          <tbody>{chart.map((c) => <tr key={c.label}><td>{c.label}</td><td><Money paise={c.inPaise} whole /></td><td><Money paise={c.outPaise} whole /></td></tr>)}</tbody>
        </table>
      </section>
      <section aria-labelledby="where" className="rounded-card border border-border bg-white p-5 shadow-e1">
        <h2 id="where" className="text-h3 text-ink-900">Where money went · {catMonth}</h2>
        {data.categories.length === 0 ? (
          <p className="text-small text-body-secondary mt-3">No spending to show yet.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {data.categories.map((c) => {
              const max = Math.max(...data.categories.map((x) => x.amountPaise), 1);
              return (
                <li key={c.category}>
                  <div className="flex justify-between text-small"><span className="text-ink-900">{c.category}</span><Money paise={c.amountPaise} whole className="font-medium text-ink-900" /></div>
                  <div className="h-1.5 rounded-pill bg-canvas mt-1" aria-hidden><div className="h-full rounded-pill bg-royal-blue" style={{ width: `${(c.amountPaise / max) * 100}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
        {data.note && <p className="mt-4 rounded-control bg-canvas p-3 text-small text-ink-700">{data.note}</p>}
      </section>
    </div>
  );
}

function ComingUp({ overview, plain = false }: { overview: Overview; plain?: boolean }) {
  const items = overview.comingUp;
  const total = items.reduce((s, c) => s + c.amountPaise, 0);
  const balance = overview.accounts.filter((a) => a.status === "ACTIVE").reduce((s, a) => s + a.availablePaise, 0);
  return (
    <section aria-labelledby="coming-up" className="rounded-card border border-border bg-white p-5 shadow-e1">
      <h2 id="coming-up" className="text-h3 text-ink-900">Coming up</h2>
      {items.length === 0 ? (
        <p className="text-small text-body-secondary mt-3">Nothing scheduled in the coming days.</p>
      ) : (
        <>
          {!plain && (
            <p className="text-small text-body-secondary mt-1">
              <Money paise={total} whole /> due · {balance >= total ? "your balance covers all of it" : "your balance doesn’t cover all of it"}
            </p>
          )}
          <ul className="mt-3 space-y-3">
            {items.map((c, i) => {
              // Date-only values ("2026-11-20") are IST business dates (TD §1).
              const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(c.date) ? `${c.date}T00:00:00+05:30` : c.date);
              const day = d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
              // Only items taken automatically say so; the card bill must be paid by the customer (ADR-0025 §6).
              return plain ? (
                <li key={i} className="text-body text-ink-900" data-testid="coming-up-item">
                  {c.autoPay !== false ? (
                    <>
                      On {day}: {c.title} <Money paise={c.amountPaise} whole /> will be paid automatically.
                    </>
                  ) : (
                    <>
                      Please pay {c.title} <Money paise={c.amountPaise} whole /> by {day}.
                    </>
                  )}
                </li>
              ) : (
                <li key={i} className="flex items-center gap-3" data-testid="coming-up-item">
                  <span className="w-12 shrink-0 rounded-control bg-canvas py-1 text-center leading-tight">
                    <span className="block text-overline text-body-secondary uppercase">{d.toLocaleDateString("en-IN", { month: "short", timeZone: "Asia/Kolkata" })}</span>
                    <span className="block text-body font-semibold text-ink-900">{d.toLocaleDateString("en-IN", { day: "2-digit", timeZone: "Asia/Kolkata" })}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-small text-ink-900 break-words">{c.title}</span>
                    <span className="block text-overline font-normal text-body-secondary">
                      {c.autoPay !== false ? (
                        "Taken automatically"
                      ) : (
                        <Link href="/cards" className="font-semibold text-royal-blue hover:underline">
                          You pay this · Pay now
                        </Link>
                      )}
                    </span>
                  </span>
                  <Money paise={c.amountPaise} whole className="text-small font-semibold text-ink-900" />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function ComfortHome({ overview }: { overview: Overview }) {
  const { customer, accounts } = overview;
  const primary = accounts.find((a) => a.isPrimary && a.status === "ACTIVE") ?? accounts.find((a) => a.status === "ACTIVE");
  const rm = customer.rm;
  const phone = (rm?.phone ?? BANK_PHONE).replace(/\s/g, "");
  const big = "flex flex-col items-center justify-center gap-2 rounded-card border border-border bg-white p-6 min-h-control text-h3 font-semibold text-ink-900 shadow-e1 hover:border-royal-blue text-center";

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-start justify-between gap-3">
        <h1 className="min-w-0 text-h1 text-deep-navy break-words">{greeting()} {customer.firstName}</h1>
        <HideToggle />
      </div>
      <section aria-labelledby="money-in" className="rounded-card bg-hero text-white p-6 shadow-e2">
        <p id="money-in" className="text-body">Money in your account</p>
        {primary ? (
          <>
            <p className="text-display font-semibold mt-2"><Money paise={primary.balancePaise} whole /></p>
            <p className="text-body mt-1 opacity-90">{TYPE_LABEL[primary.type]} account ·· {primary.accountNumberMasked.slice(-4)}</p>
          </>
        ) : (
          <p className="text-body mt-2">You have no active account.</p>
        )}
      </section>
      <nav aria-label="Main actions" className="grid grid-cols-2 gap-4">
        <Link href="/payments/transfer" className={big}><ArrowLeftRight className="h-8 w-8 text-royal-blue" aria-hidden />Send money</Link>
        <Link href="/payments/bills" className={big}><Receipt className="h-8 w-8 text-royal-blue" aria-hidden />Pay bills</Link>
        <Link href="/accounts" className={big}><Wallet className="h-8 w-8 text-royal-blue" aria-hidden />Balance</Link>
        <a href={`tel:${phone}`} className={big}>
          <Phone className="h-8 w-8 text-royal-blue" aria-hidden />
          {rm ? `Call ${rm.name.split(" ")[0]}` : "Call my RM"}
          <span className="text-small font-normal text-body-secondary">Sandbox: no real call is placed</span>
        </a>
      </nav>
      <ComingUp overview={overview} plain />
    </div>
  );
}
