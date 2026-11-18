"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { banking, type AccountDetails, type ActivityItem, type Page } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useBanking } from "@/components/shell/banking-context";
import { BalanceLineChart, CallUsNote, Money } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { ActivityTable, DateRange, isoDay, Pagination, rate, TIER_LABEL, TYPE_LABEL, TypeFilter } from "@/components/banking/activity-list";

const PAGE_SIZE = 10;

function fyLabel() {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `FY ${String(y).slice(2)}–${String(y + 1).slice(2)}`;
}

export default function AccountDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { overview } = useBanking();
  const [acc, setAcc] = useState<AccountDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    setAcc(null);
    setError(null);
    banking.account(id).then(setAcc).catch((e) => setError(e instanceof ApiError ? (e.status === 404 ? "We couldn’t find this account." : e.message) : "Could not load this account."));
  }, [id]);

  if (error) return <div className="space-y-3"><p role="alert" className="text-body text-error">{error}</p><Link href="/accounts" className="text-royal-blue underline">Back to My Accounts</Link></div>;
  if (!acc) return <p role="status" className="text-small text-body-secondary">Loading account…</p>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(acc.accountNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice("Could not copy — please select the number instead.");
    }
  };

  const download = async () => {
    setDownloading(true);
    setNotice(null);
    try {
      await banking.downloadStatement(acc.id, { format: "pdf" });
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "Could not download the statement.");
    } finally {
      setDownloading(false);
    }
  };

  const shown = reveal ? acc.accountNumber.replace(/(.{4})/g, "$1 ").trim() : acc.accountNumberMasked;
  const active = acc.status === "ACTIVE";

  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb" className="text-small text-body-secondary">
        <Link href="/dashboard" className="hover:underline">Overview</Link> / <Link href="/accounts" className="hover:underline">My Accounts</Link> / <span aria-current="page">{TYPE_LABEL[acc.type]} Account</span>
      </nav>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-h1 text-deep-navy">
            {TYPE_LABEL[acc.type]} Account · {TIER_LABEL[overview.customer.tier]}{" "}
            <span className={cn("align-middle rounded-badge px-2 py-0.5 text-small font-medium", active ? "bg-[#E6F4EE] text-success" : "bg-canvas text-ink-700")}>{active ? "Active" : "Closed"}</span>
          </h1>
          <p className="text-small text-body-secondary mt-2 flex flex-wrap items-center gap-3">
            <span>Account no. <span className="font-mono text-ink-900">{shown}</span></span>
            <Button variant="ghost" onClick={() => setReveal((r) => !r)} aria-pressed={reveal}>{reveal ? "Hide" : "Show"}</Button>
            <Button variant="ghost" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {active && <Button asChild><Link href={`/payments/transfer?from=${acc.id}`}>Transfer</Link></Button>}
          <Button variant="secondary" onClick={download} loading={downloading} loadingText="Preparing…">Download statement</Button>
        </div>
      </div>
      {notice && <p role="status" className="text-small text-ink-700 rounded-control bg-canvas p-3">{notice}</p>}

      <section aria-label="Balances" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          ["Available balance", <Money key="a" paise={acc.availablePaise} />],
          ["Ledger balance", <Money key="l" paise={acc.balancePaise} />],
          ["On hold (lien)", <Money key="h" paise={acc.holdPaise} />],
          ["Interest rate", `${rate(acc.interestRateBps)} p.a.`],
        ].map(([label, value], i) => (
          <div key={i} className={cn("rounded-card border border-border bg-white p-4 shadow-e1", i === 0 && "border-royal-blue/40")}>
            <p className="text-small text-body-secondary">{label}</p>
            <p className={cn("font-semibold text-ink-900 mt-1 break-words", i === 0 ? "text-h2" : "text-h3")}>{value}</p>
          </div>
        ))}
      </section>

      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-card border border-border bg-white p-5 shadow-e1 text-small">
        <Field label="IFSC" value={acc.ifsc} />
        <Field label="Branch" value={acc.branch} />
        <Field label="Account type" value={`${TYPE_LABEL[acc.type]} · Individual`} />
        <Field label="Opened on" value={formatDate(acc.openedAt)} />
        <Field
          label={`Interest earned ${fyLabel()}`}
          value={<><Money paise={acc.interestEarnedFyPaise} />{acc.nextInterestCreditOn && ` · next credit ${formatDate(acc.nextInterestCreditOn)}`}</>}
        />
        <Field label="Nominee" value={acc.nominee ? `Registered · ${acc.nominee}` : "Not registered"} />
      </dl>

      <div className="grid gap-4 lg:grid-cols-3">
        <BalanceHistory id={acc.id} />
        <section aria-labelledby="manage" className="rounded-card border border-border bg-white p-5 shadow-e1">
          <h2 id="manage" className="text-h3 text-ink-900 mb-2">Manage account</h2>
          <ul className="divide-y divide-border">
            <ManageItem label="Account preferences" onClick={() => setNotice("Account preferences — sandbox: request noted.")} />
            <li><Link href={`/statements?account=${acc.id}`} className="flex items-center justify-between py-3 text-body text-ink-900 hover:text-royal-blue">Statements &amp; certificates<ChevronRight className="h-4 w-4" aria-hidden /></Link></li>
            <ManageItem label="Request cheque book" onClick={() => setNotice("Cheque book request — sandbox: request noted. Nothing is posted.")} />
            <ManageItem label="Update nominee" onClick={() => setNotice("Nominee update — sandbox: request noted. Nothing is changed.")} />
            <ManageItem label="Request account closure" onClick={() => setNotice("Account closure — sandbox: request noted. Your account stays open.")} />
          </ul>
        </section>
      </div>

      <Activity id={acc.id} />
      <CallUsNote text="Questions about your money? Call us" />
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-body-secondary">{label}</dt>
      <dd className="text-body text-ink-900 mt-0.5">{value}</dd>
    </div>
  );
}

function ManageItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="w-full flex items-center justify-between py-3 text-left text-body text-ink-900 hover:text-royal-blue">
        {label}<ChevronRight className="h-4 w-4" aria-hidden />
      </button>
    </li>
  );
}

function BalanceHistory({ id }: { id: string }) {
  const [months, setMonths] = useState<3 | 6 | 12>(12);
  const [points, setPoints] = useState<{ date: string; balancePaise: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPoints(null);
    setError(null);
    banking.balanceHistory(id, months).then((r) => setPoints(r.points)).catch((e) => setError(e instanceof ApiError ? e.message : "Could not load balance history."));
  }, [id, months]);

  return (
    <section aria-labelledby="bal-hist" className="rounded-card border border-border bg-white p-5 shadow-e1 lg:col-span-2">
      <div className="flex items-center justify-between mb-3">
        <h2 id="bal-hist" className="text-h3 text-ink-900">Balance history</h2>
        <div role="group" aria-label="Period" className="inline-flex max-w-full flex-wrap rounded-control bg-canvas p-1 gap-1">
          {([3, 6, 12] as const).map((m) => (
            <button key={m} type="button" aria-pressed={months === m} onClick={() => setMonths(m)} className={cn("rounded-control px-3 py-1 text-small font-medium", months === m ? "bg-white text-ink-900 shadow-e1" : "text-slate-600")}>
              {m}M
            </button>
          ))}
        </div>
      </div>
      {error ? <p role="alert" className="text-small text-error">{error}</p> : !points ? <p role="status" className="text-small text-body-secondary">Loading…</p> : (
        <>
          <BalanceLineChart points={points} />
          {points.length > 1 && (
            <p className="sr-only">
              Balance went from <Money paise={points[0].balancePaise} /> on {formatDate(points[0].date)} to <Money paise={points[points.length - 1].balancePaise} /> on {formatDate(points[points.length - 1].date)}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Activity({ id }: { id: string }) {
  const [type, setType] = useState("all");
  const [range, setRange] = useState(() => {
    const now = new Date();
    return { from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDay(now) };
  });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ActivityItem> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    banking.activity(id, { type, from: range.from, to: range.to, page, pageSize: PAGE_SIZE }).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : "Could not load activity."));
  }, [id, type, range, page]);
  useEffect(load, [load]);

  const rangeText = range.from && range.to ? `${formatDate(range.from + "T12:00:00")} – ${formatDate(range.to + "T12:00:00")}` : "All dates";

  return (
    <section aria-labelledby="activity" className="rounded-card border border-border bg-white p-5 shadow-e1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="activity" className="text-h3 text-ink-900">Account activity</h2>
        <p className="text-small text-body-secondary">{data ? `${data.total} transactions · ` : ""}{rangeText}</p>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 my-4">
        <DateRange idPrefix="act" from={range.from} to={range.to} onChange={(r) => { setRange(r); setPage(1); }} />
        <TypeFilter value={type} onChange={(v) => { setType(v); setPage(1); }} />
      </div>
      {error ? (
        <div className="space-y-2"><p role="alert" className="text-small text-error">{error}</p><Button variant="secondary" size="sm" onClick={load}>Try again</Button></div>
      ) : !data ? (
        <p role="status" className="text-small text-body-secondary">Loading activity…</p>
      ) : data.items.length === 0 ? (
        <p className="text-small text-body-secondary py-6 text-center">No transactions in this period.</p>
      ) : (
        <>
          <ActivityTable items={data.items} />
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}
