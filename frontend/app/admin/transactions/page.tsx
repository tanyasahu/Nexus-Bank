"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { adminApi } from "@/lib/admin-api";
import type { AdminJournalRow, AdminPayment } from "@/lib/admin-types";
import {
  AdminTabs, Card, CustomerCell, DataTable, DateInput, ErrorState, FilterBar, PageHeader, Pagination, PaymentChip, RequirePerms, SearchBox, Sel, StatusChip,
  cx, linkCls, useAsync, useDebounced, useUrlParam,
} from "@/components/admin/ui";
import { LedgerDrawer, MODE_LABEL, PaymentDrawer } from "@/components/admin/transaction-drawers";
import { formatIst, formatMoney } from "@/components/admin/format";

export default function TransactionsPage() {
  return (
    <RequirePerms any={["transactions.view"]}>
      <Transactions />
    </RequirePerms>
  );
}

const JOURNAL_TYPES = ["OPENING", "SAMPLE", "TRANSFER", "UPI", "BILL", "INTEREST", "SETTLEMENT", "REVERSAL", "FEE", "CARD_PURCHASE", "CARD_BILL", "LOAN_DISBURSAL", "LOAN_REPAYMENT", "DEPOSIT_FUNDING", "DEPOSIT_INTEREST", "DEPOSIT_MATURITY", "DEPOSIT_PREMATURE"];
const typeLabel = (t: string) => t.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

function Transactions() {
  const [view, setView] = useUrlParam("view", "payments");
  const [open, setOpen] = useUrlParam("open");
  const router = useRouter();
  const pathname = usePathname();
  const v = view === "ledger" ? "ledger" : "payments";
  return (
    <>
      <PageHeader title="Transaction management" />
      <AdminTabs
        label="Transaction views"
        tabs={[{ key: "payments", label: "Payments" }, { key: "ledger", label: "Ledger entries" }]}
        value={v}
        onChange={(k) => { setOpen(null); setView(k); }}
      />
      <Card className="min-w-0">
        {v === "payments" ? (
          <PaymentsView open={open} setOpen={setOpen} />
        ) : (
          <LedgerView open={open} setOpen={setOpen} openPayment={(id) => router.replace(`${pathname}?view=payments&open=${id}`, { scroll: false })} />
        )}
      </Card>
    </>
  );
}

function PaymentsView({ open, setOpen }: { open: string; setOpen: (v: string | null) => void }) {
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get("status") ?? "");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("");
  const [kind, setKind] = useState("");
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const customerId = sp.get("customerId") ?? undefined;
  const dq = useDebounced(q);
  const state = useAsync(
    () => adminApi.payments({ q: dq.trim(), status, mode, kind, minAmountPaise: amount, from, to, customerId, page, pageSize }),
    [dq, status, mode, kind, amount, from, to, customerId, page, pageSize],
  );
  const d = state.data;
  const c = d?.counts;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const tab = (key: string, label: string, n: number | undefined, danger = false) => ({ key, label, badge: n ?? null, badgeTone: danger ? ("danger" as const) : ("muted" as const) });
  return (
    <>
      <AdminTabs
        label="Payment status"
        tabs={[tab("ALL", "All", c?.all), tab("AWAITING_OTP", "Awaiting OTP", c?.awaitingOtp), tab("PROCESSING", "Processing", c?.processing), tab("SUCCESS", "Success", c?.success), tab("FAILED", "Failed", c?.failed, true)]}
        value={status || "ALL"}
        onChange={(k) => reset(() => setStatus(k === "ALL" ? "" : k))}
      />
      <FilterBar tight>
        <SearchBox label="Search payments" placeholder="Reference, UTR, payee, customer, account" value={q} onChange={(x) => reset(() => setQ(x))} />
        <Sel label="Method" value={mode} onChange={(x) => reset(() => setMode(x))} options={[["", "All methods"], ["UPI", "UPI"], ["IMPS", "IMPS"], ["NEFT", "NEFT"], ["RTGS", "RTGS"], ["INTERNAL", "Internal"], ["BILLPAY", "Bill pay"]]} />
        <Sel label="Kind" value={kind} onChange={(x) => reset(() => setKind(x))} options={[["", "All kinds"], ["TRANSFER", "Transfer"], ["UPI", "UPI"], ["BILL", "Bill"], ["CARD_BILL", "Card bill"]]} />
        <Sel label="Amount" value={amount} onChange={(x) => reset(() => setAmount(x))} options={[["", "Any amount"], ["20000000", "Above ₹2,00,000"], ["100000000", "Above ₹10,00,000"]]} />
        <DateInput label="From date" value={from} onChange={(x) => reset(() => setFrom(x))} />
        <DateInput label="To date" value={to} onChange={(x) => reset(() => setTo(x))} />
      </FilterBar>
      {state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : (
        <>
          <DataTable<AdminPayment>
            label="Payments"
            minWidth={1000}
            rows={d ? d.items : null}
            loading={state.loading}
            rowKey={(r) => r.id}
            empty="No transactions match these filters."
            columns={[
              { key: "t", header: "Timestamp", render: (r) => <span className="whitespace-nowrap text-admin-muted">{formatIst(r.createdAt, true)}</span> },
              { key: "ref", header: "Reference", render: (r) => <button type="button" className={cx(linkCls, "bg-transparent p-0")} onClick={() => setOpen(r.id)}>{r.reference}</button> },
              { key: "c", header: "Customer", render: (r) => <CustomerCell c={r.customer} /> },
              { key: "p", header: "Payee", render: (r) => r.payeeName },
              { key: "m", header: "Method", render: (r) => MODE_LABEL[r.mode] ?? r.mode },
              { key: "s", header: "Status", render: (r) => <PaymentChip status={r.status} /> },
              { key: "a", header: "Amount", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.amountPaise)}</b> },
            ]}
          />
          {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
        </>
      )}
      {open ? <PaymentDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function LedgerView({ open, setOpen, openPayment }: { open: string; setOpen: (v: string | null) => void; openPayment: (id: string) => void }) {
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.ledger({ q: dq.trim(), type, from, to, page, pageSize }), [dq, type, from, to, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <>
      <FilterBar tight>
        <SearchBox label="Search ledger entries" placeholder="Reference, description, account" value={q} onChange={(x) => reset(() => setQ(x))} />
        <Sel label="Entry type" value={type} onChange={(x) => reset(() => setType(x))} options={[["", "All types"], ...JOURNAL_TYPES.map((t) => [t, typeLabel(t)] as [string, string])]} />
        <DateInput label="From date" value={from} onChange={(x) => reset(() => setFrom(x))} />
        <DateInput label="To date" value={to} onChange={(x) => reset(() => setTo(x))} />
      </FilterBar>
      {state.error ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : (
        <>
          <DataTable<AdminJournalRow>
            label="Ledger entries"
            minWidth={1000}
            rows={d ? d.items : null}
            loading={state.loading}
            rowKey={(r) => r.id}
            empty="No transactions match these filters."
            columns={[
              { key: "t", header: "Timestamp", render: (r) => <span className="whitespace-nowrap text-admin-muted">{formatIst(r.createdAt, true)}</span> },
              { key: "ref", header: "Reference", render: (r) => <button type="button" className={cx(linkCls, "bg-transparent p-0")} onClick={() => setOpen(r.id)}>{r.reference}</button> },
              { key: "type", header: "Type", render: (r) => <StatusChip tone="neutral">{typeLabel(r.type)}</StatusChip> },
              { key: "d", header: "Description", render: (r) => r.description },
              { key: "c", header: "Customers", render: (r) => (r.customers.length ? r.customers.map((c) => c.name).join(", ") : "—") },
              { key: "a", header: "Amount", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.amountPaise)}</b> },
            ]}
          />
          {d ? <Pagination page={page} pageSize={pageSize} total={d.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} /> : null}
        </>
      )}
      {open ? <LedgerDrawer id={open} onClose={() => setOpen(null)} onOpenPayment={openPayment} /> : null}
    </>
  );
}
