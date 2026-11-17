"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { formatDate, formatINR } from "@/lib/money";
import { banking, type Beneficiary, type Receipt, type Schedule } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money, PageHeader, StatusPill } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorText, LimitBar, errorMessage, modeLabel, useLimits } from "@/components/payments/shared";
import { ScheduleCard, ScheduleForm } from "@/components/payments/schedules";

const TABS = [
  ["transfer", "Transfer"],
  ["upi", "UPI payment"],
  ["beneficiaries", "Beneficiaries"],
  ["history", "Transfer history"],
  ["scheduled", "Scheduled transfers"],
] as const;

export default function PaymentsPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <PaymentsHub />
    </Suspense>
  );
}

function PaymentsHub() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const limits = useLimits();
  const requested = params.get("tab");
  const tab = TABS.some(([k]) => k === requested) ? requested! : "transfer";

  const [bens, setBens] = useState<Beneficiary[] | null>(null);
  const [benError, setBenError] = useState<string | null>(null);
  useEffect(() => {
    banking
      .beneficiaries()
      .then(setBens)
      .catch((e) => setBenError(errorMessage(e)));
  }, []);

  return (
    <div>
      <PageHeader
        title="Payments & Transfers"
        actions={
          <Button asChild>
            <Link href="/payments/transfer">New transfer</Link>
          </Button>
        }
      />
      {limits && (
        <div className="mb-6 max-w-xl space-y-2">
          <p className="text-small text-ink-700">
            Daily limit used <Money paise={limits.usedTodayPaise} whole className="font-semibold" /> of {formatINR(limits.dailyLimitPaise, { whole: true })}
          </p>
          <LimitBar used={limits.usedTodayPaise} total={limits.dailyLimitPaise} />
        </div>
      )}
      <Tabs value={tab} onValueChange={(v) => router.replace(`${pathname}?tab=${v}`, { scroll: false })}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="h-auto">
            {TABS.map(([k, l]) => (
              <TabsTrigger key={k} value={k}>
                {l}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="transfer">
          <TransferTab bens={bens} error={benError} />
        </TabsContent>
        <TabsContent value="upi">
          <UpiTab />
        </TabsContent>
        <TabsContent value="beneficiaries">
          <BeneficiariesTab bens={bens} error={benError} />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab />
        </TabsContent>
        <TabsContent value="scheduled">
          <ScheduledTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TransferTab({ bens, error }: { bens: Beneficiary[] | null; error: string | null }) {
  const { overview } = useBanking();
  const ownCount = overview.accounts.filter((a) => a.status === "ACTIVE").length;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-4 min-w-0">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-h3 text-ink-900">Send to a payee</h2>
            <Button asChild variant="ghost">
              <Link href="/beneficiaries?add=1">Add a new person</Link>
            </Button>
          </div>
          <ErrorText>{error}</ErrorText>
          {bens && bens.length === 0 && <p className="text-small text-body-secondary">No beneficiaries yet. Add a payee to send money with.</p>}
          <ul className="divide-y divide-border">
            {bens?.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-body font-medium text-ink-900 truncate">{b.nickname || b.name}</p>
                  <p className="text-small text-body-secondary truncate">
                    {b.bankName} · {b.accountNumberMasked}
                  </p>
                </div>
                <Button asChild size="sm">
                  <Link href={`/payments/transfer?beneficiary=${b.id}`} aria-label={`Send money to ${b.name}`}>
                    Send
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Card>
        <div className="grid gap-3 sm:grid-cols-2">
          {ownCount > 1 && (
            <Card className="p-5 space-y-2">
              <h2 className="text-h3 text-ink-900">Between your accounts</h2>
              <p className="text-small text-body-secondary">Move money between your own NEXUS accounts — instant, free.</p>
              <Button asChild variant="secondary">
                <Link href="/payments/transfer">Move money</Link>
              </Button>
            </Card>
          )}
          <Card className="p-5 space-y-2">
            <h2 className="text-h3 text-ink-900">Pay a bill</h2>
            <p className="text-small text-body-secondary">Electricity, mobile, broadband and more.</p>
            <Button asChild variant="secondary">
              <Link href="/payments/bills">Pay a bill</Link>
            </Button>
          </Card>
        </div>
      </div>
      <aside className="space-y-3">
        <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
          IMPS up to ₹5,00,000 per transfer · RTGS from ₹2,00,000 · NEFT runs 24×7 with no upper limit.
        </p>
        <CallUsNote />
      </aside>
    </div>
  );
}

function UpiTab() {
  const { overview } = useBanking();
  return (
    <Card className="max-w-xl p-5 space-y-3">
      <h2 className="text-h3 text-ink-900">Pay with UPI</h2>
      {overview.customer.upiId && (
        <p className="text-body text-ink-700">
          Your UPI ID: <strong className="text-ink-900">{overview.customer.upiId}</strong>
        </p>
      )}
      <p className="text-small text-body-secondary">Send up to ₹1,00,000 to any UPI ID.</p>
      <Button asChild>
        <Link href="/payments/upi">Pay a UPI ID</Link>
      </Button>
      <CallUsNote />
    </Card>
  );
}

function BeneficiariesTab({ bens, error }: { bens: Beneficiary[] | null; error: string | null }) {
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-h3 text-ink-900">Your beneficiaries</h2>
        <Button asChild variant="ghost">
          <Link href="/beneficiaries">Manage beneficiaries</Link>
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
      {bens && bens.length === 0 && <p className="text-small text-body-secondary">No beneficiaries yet.</p>}
      <ul className="divide-y divide-border">
        {bens?.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="text-body text-ink-900">{b.nickname ? `${b.nickname} (${b.name})` : b.name}</span>
            <span className="text-small text-body-secondary">
              {b.bankName} · {b.accountNumberMasked} · {b.ifsc}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function HistoryTab() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Receipt[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    banking
      .payments(page, 20)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [page]);

  const download = async (id: string) => {
    setDownloading(id);
    setError(null);
    try {
      await banking.downloadReceipt(id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDownloading(null);
    }
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Card className="p-0 overflow-hidden">
      <ErrorText>{error}</ErrorText>
      {!data && !error && <p className="p-5 text-body-secondary">Loading…</p>}
      {data && data.items.length === 0 && <p className="p-5 text-body-secondary">No payments yet.</p>}
      <ul className="divide-y divide-border">
        {data?.items
          .filter((r) => r.status !== "AWAITING_OTP")
          .map((r) => (
            <li key={r.paymentId} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-4">
              <div className="min-w-0">
                <p className="text-body font-medium text-ink-900 truncate">{r.payeeName}</p>
                <p className="text-small text-body-secondary">
                  {formatDate(r.createdAt, true)} · {modeLabel(r.mode)} · <span className="font-mono">{r.reference}</span>
                </p>
              </div>
              <div className="flex items-center gap-3 sm:justify-end">
                <StatusPill status={r.status} />
                <Money paise={-r.amountPaise} className="font-semibold text-ink-900" />
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={downloading === r.paymentId}
                loadingText="Preparing PDF…"
                onClick={() => download(r.paymentId)}
                aria-label={`Download receipt ${r.reference}`}
              >
                Receipt
              </Button>
            </li>
          ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-border p-3">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-small text-body-secondary">
            Page {page} of {pages}
          </span>
          <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </Card>
  );
}

function ScheduledTab() {
  const [list, setList] = useState<Schedule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [done, setDone] = useState<string | null>(null);

  const load = () =>
    banking
      .schedules()
      .then(setList)
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
  }, []);

  const visible = list?.filter((s) => s.status !== "CANCELLED" && s.status !== "AWAITING_OTP") ?? [];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-3 min-w-0">
        {done && (
          <p role="status" className="rounded-control border border-success/30 bg-[#E6F4EE] p-3 text-small text-ink-900">
            {done}
          </p>
        )}
        <ErrorText>{error}</ErrorText>
        {list && visible.length === 0 && <p className="text-body-secondary">No scheduled transfers yet.</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {visible.map((s) => (
            <ScheduleCard key={s.id} s={s} onChange={(u) => setList((l) => l?.map((x) => (x.id === u.id ? u : x)) ?? null)} />
          ))}
        </div>
      </div>
      <div className="space-y-3">
        {showForm ? (
          <ScheduleForm
            key={formKey}
            onDone={(s) => {
              setDone(`Scheduled ${formatINR(s.amountPaise)} to ${s.beneficiaryName}. Next on ${formatDate(s.nextRunAt)}.`);
              setShowForm(false);
              setFormKey((k) => k + 1);
              void load();
            }}
          />
        ) : (
          <Button
            className="w-full"
            onClick={() => {
              setDone(null);
              setShowForm(true);
            }}
          >
            Schedule a transfer
          </Button>
        )}
        {!showForm && <CallUsNote />}
      </div>
    </div>
  );
}
