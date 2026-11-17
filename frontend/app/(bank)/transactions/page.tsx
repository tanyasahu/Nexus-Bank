"use client";

import { useCallback, useEffect, useState } from "react";
import { banking, type ActivityItem, type Page } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActivityTable, DateRange, Pagination, TYPE_LABEL, TypeFilter } from "@/components/banking/activity-list";

const PAGE_SIZE = 20;
const selectCls = "min-h-control rounded-control border border-border bg-white px-3 text-body text-ink-900";

export default function TransactionsPage() {
  const { overview } = useBanking();
  const [accountId, setAccountId] = useState("");
  const [type, setType] = useState("all");
  const [range, setRange] = useState({ from: "", to: "" });
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ActivityItem> | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Debounce the search box so each keystroke isn't a request.
  useEffect(() => {
    const t = setTimeout(() => { setQuery(q.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(() => {
    setError(null);
    setData(null);
    banking
      .transactions({ accountId: accountId || undefined, type, from: range.from || undefined, to: range.to || undefined, q: query || undefined, page, pageSize: PAGE_SIZE })
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load transactions."));
  }, [accountId, type, range, query, page]);
  useEffect(load, [load]);

  const label = (id: string) => {
    const a = overview.accounts.find((x) => x.id === id);
    return a ? `${TYPE_LABEL[a.type]} ·· ${a.accountNumberMasked.slice(-4)}` : undefined;
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Transactions" subtitle="All your accounts in one place" />
      <section className="rounded-card border border-border bg-white p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1 w-full sm:w-auto">
            <Label htmlFor="tx-search">Search</Label>
            <Input id="tx-search" type="search" placeholder="Name, reference or note" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tx-account">Account</Label>
            <select id="tx-account" className={selectCls} value={accountId} onChange={(e) => { setAccountId(e.target.value); setPage(1); }}>
              <option value="">All accounts</option>
              {overview.accounts.map((a) => <option key={a.id} value={a.id}>{label(a.id)}</option>)}
            </select>
          </div>
          <DateRange idPrefix="tx" from={range.from} to={range.to} onChange={(r) => { setRange(r); setPage(1); }} />
        </div>
        <TypeFilter value={type} onChange={(v) => { setType(v); setPage(1); }} />

        {error ? (
          <div className="space-y-2"><p role="alert" className="text-small text-error">{error}</p><Button variant="secondary" size="sm" onClick={load}>Try again</Button></div>
        ) : !data ? (
          <p role="status" className="text-small text-body-secondary">Loading transactions…</p>
        ) : data.items.length === 0 ? (
          <p className="text-small text-body-secondary py-6 text-center">No transactions match these filters.</p>
        ) : (
          <>
            <ActivityTable items={data.items} showBalance={!!accountId} accountLabel={accountId ? undefined : label} />
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      <CallUsNote text="Questions about your money? Call us" />
    </div>
  );
}
