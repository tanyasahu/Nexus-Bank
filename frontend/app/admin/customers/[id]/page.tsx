"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import type { AdminAuditEntry, AdminCustomer, CustomerHoldings, CustomerStatus, StatusChangeResult } from "@/lib/admin-types";
import {
  AdminTabs, Async, Btn, Card, CustomerStatusChip, DataTable, EmptyState, Initials, KycChip, Modal, PaymentChip, ReasonField, RequirePerms, StatusChip,
  cx, errorMessage, linkCls, useAsync, useUrlParam, validReason, type TabDef,
} from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { STATUS_LABEL, ACCOUNT_TYPE_LABEL, DEPOSIT_LABEL, formatAuditTime, formatDateOnly, formatIst, formatMoney, formatRate } from "@/components/admin/format";

export default function CustomerProfilePage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["customers.view"]}>
      <Profile id={params.id} />
    </RequirePerms>
  );
}

function Profile({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.customer(id), [id]);
  const [override, setOverride] = useState<AdminCustomer | null>(null);
  const [tab, setTab] = useUrlParam("tab", "accounts");
  const c = override && state.data && override.id === state.data.id ? override : state.data;

  const tabs: TabDef[] = [
    { key: "accounts", label: "Accounts" },
    { key: "kyc", label: "KYC" },
    ...(can("transactions.view") ? [{ key: "transactions", label: "Transactions" }] : []),
    ...(can("audit.view") ? [{ key: "timeline", label: "Activity timeline" }] : []),
    ...(can("customers.status", "customers.close") ? [{ key: "status", label: "Status management" }] : []),
  ];
  const active = tabs.some((t) => t.key === tab) ? tab : "accounts";

  return (
    <Async state={state}>
      {() =>
        c ? (
          <>
            <Card className="flex flex-wrap items-center gap-5 p-5">
              <Initials name={c.name} size={56} soft />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="m-0 text-[22px] font-semibold">{c.name}</h1>
                  <CustomerStatusChip status={c.status} />
                </div>
                <p className="m-0 mt-1 break-words text-[13px] text-admin-muted">
                  {c.customerNumber ?? "No customer number"} · {c.mobile} · {c.email} · customer since {new Date(c.createdAt).getFullYear()}
                </p>
              </div>
              {can("customers.status", "customers.close") ? (
                <Btn variant="dangerTint" onClick={() => setTab("status")}>Change status</Btn>
              ) : null}
            </Card>
            <AdminTabs label="Customer sections" tabs={tabs} value={active} onChange={(k) => setTab(k === "accounts" ? null : k)} />
            <div role="tabpanel" aria-labelledby={`tab-${active}`} className="min-w-0">
                {active === "accounts" && <AccountsTab id={id} />}
                {active === "kyc" && <KycTab id={id} />}
                {active === "transactions" && <TransactionsTab id={id} />}
                {active === "timeline" && <TimelineTab id={id} />}
                {active === "status" && <StatusTab customer={c} onChanged={(n) => { setOverride(n); }} />}
            </div>
          </>
        ) : null
      }
    </Async>
  );
}

/* -------------------------------------------------------------- Accounts */

function HoldCard({ title, chip, number, amount, meta, href }: { title: string; chip: React.ReactNode; number: string; amount: string; meta: string; href?: string }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2"><span className="text-[14px] font-semibold">{title}</span>{chip}</div>
      <div className="text-[12px] text-admin-muted">{number}</div>
      <div className="text-[20px] font-semibold">{amount}</div>
      <div className="text-[12px] text-admin-muted">{meta}</div>
    </>
  );
  const cls = "flex flex-col gap-1.5 rounded-xl border border-admin-border bg-white p-4 text-admin-ink no-underline";
  return href ? <Link href={href} className={cx(cls, "hover:bg-admin-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue")}>{body}</Link> : <div className={cls}>{body}</div>;
}

const simpleChip = (s: string) => <StatusChip tone={s === "ACTIVE" ? "ok" : s === "LOCKED" ? "warn" : s === "BLOCKED" ? "fail" : "neutral"}>{s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ")}</StatusChip>;

function AccountsTab({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.customerHoldings(id), [id]);
  return (
    <Async state={state}>
      {(h: CustomerHoldings) => {
        const total = h.accounts.length + h.cards.length + h.loans.length + h.deposits.length;
        if (total === 0) return <Card><EmptyState>This customer has no accounts or products yet.</EmptyState></Card>;
        return (
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
            {h.accounts.map((a) => (
              <HoldCard key={a.id} title={`${ACCOUNT_TYPE_LABEL[a.type]}${a.isPrimary ? " · Primary" : ""}`} chip={simpleChip(a.status)} number={a.accountNumber} amount={formatMoney(a.balancePaise)} meta={`Available ${formatMoney(a.availablePaise)}${a.holdPaise ? ` · On hold ${formatMoney(a.holdPaise)}` : ""}`} href={can("accounts.view") ? `/admin/accounts/${a.id}` : undefined} />
            ))}
            {h.deposits.map((d) => (
              <HoldCard key={d.id} title={DEPOSIT_LABEL[d.product]} chip={simpleChip(d.status === "CLOSED_PREMATURE" ? "CLOSED" : d.status)} number={d.depositNumber} amount={formatMoney(d.principalPaise)} meta={`${formatRate(d.rateBps)} · matures ${formatDateOnly(d.maturityDate)}`} href={can("deposits.view") ? `/admin/deposits/${d.id}` : undefined} />
            ))}
            {h.cards.map((k) => (
              <HoldCard key={k.id} title={`${k.kind === "CREDIT" ? "Credit card" : "Debit card"} · ${k.product}`} chip={simpleChip(k.status)} number={`•• ${k.panLast4}`} amount={k.kind === "CREDIT" ? `${formatMoney(k.outstandingPaise)} due` : `Expires ${k.expiry}`} meta={k.kind === "CREDIT" ? `Limit ${formatMoney(k.creditLimitPaise)}` : `Linked to ${k.accountNumber}`} href={can("cards.view") ? `/admin/cards/${k.id}` : undefined} />
            ))}
            {h.loans.map((l) => (
              <HoldCard key={l.id} title={l.productName} chip={l.overdue ? <StatusChip tone="fail">Overdue</StatusChip> : simpleChip(l.status)} number={l.loanNumber} amount={`${formatMoney(l.outstandingPrincipalPaise)} o/s`} meta={`EMI ${formatMoney(l.emiPaise)}${l.overdue ? ` · ${l.daysPastDue} days past due` : ""}`} href={can("loans.view") ? `/admin/loans/${l.id}` : undefined} />
            ))}
          </div>
        );
      }}
    </Async>
  );
}

/* ------------------------------------------------------------------- KYC */

function KycTab({ id }: { id: string }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.customerKyc(id), [id]);
  return (
    <Async state={state}>
      {(k) => (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex items-center gap-2 text-[13px]">Current status <KycChip status={k.kycStatus} /></div>
          {k.submissions.length === 0 ? <EmptyState>No KYC submissions yet.</EmptyState> : (
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {k.submissions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-admin-border p-3.5 text-[13px]">
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2"><KycChip status={s.status} /> <span className="text-admin-muted">Submitted {formatIst(s.submittedAt)}</span></span>
                    <span className="text-admin-muted">
                      {s.reviewedAt ? `Decided ${formatIst(s.reviewedAt)}${s.reviewedBy ? ` by ${s.reviewedBy.name}` : ""}` : "No decision yet"}
                      {s.autoChecks ? ` · ${s.autoChecks.passed} of ${s.autoChecks.total} auto-checks passed` : ""}
                    </span>
                    {s.reviewerNote ? <span>Note: {s.reviewerNote}</span> : null}
                  </div>
                  {can("kyc.review") ? <Link href={`/admin/kyc/${s.id}`} className={linkCls}>Open review</Link> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </Async>
  );
}

/* ---------------------------------------------------------- Transactions */

function TransactionsTab({ id }: { id: string }) {
  const state = useAsync(() => adminApi.payments({ customerId: id, pageSize: 10 }), [id]);
  return (
    <Async state={state}>
      {(p) => (
        <Card className="flex flex-col">
          <DataTable
            label="Customer payments"
            minWidth={700}
            rows={p.items}
            rowKey={(r) => r.id}
            empty="No transactions match these filters."
            columns={[
              { key: "t", header: "Time", render: (r) => formatIst(r.createdAt) },
              { key: "ref", header: "Reference", render: (r) => <Link href={`/admin/transactions?view=payments&open=${r.id}`} className={linkCls}>{r.reference}</Link> },
              { key: "payee", header: "Payee", render: (r) => r.payeeName },
              { key: "m", header: "Method", render: (r) => r.mode },
              { key: "s", header: "Status", render: (r) => <PaymentChip status={r.status} /> },
              { key: "a", header: "Amount", align: "right", render: (r) => <b className="font-semibold">{formatMoney(r.amountPaise)}</b> },
            ]}
          />
          <Link href={`/admin/transactions?view=payments&customerId=${id}`} className={cx(linkCls, "border-t border-admin-divider px-4 py-3 text-[13px]")}>Open in Transactions →</Link>
        </Card>
      )}
    </Async>
  );
}

/* -------------------------------------------------------------- Timeline */

const dotColor = (e: AdminAuditEntry) =>
  e.action === "CUSTOMER_STATUS_CHANGED" ? "#C8312F" : e.actorType === "ADMIN" ? "#315CF5" : e.actorType === "CUSTOMER" ? "#12805C" : "#5A6478";

function TimelineTab({ id }: { id: string }) {
  const [pages, setPages] = useState(1);
  const state = useAsync(async () => {
    const out: AdminAuditEntry[] = [];
    let total = 0;
    for (let p = 1; p <= pages; p++) {
      const r = await adminApi.audit({ customerId: id, page: p, pageSize: 25 });
      out.push(...r.items);
      total = r.total;
    }
    return { items: out, total };
  }, [id, pages]);
  return (
    <Async state={state}>
      {(d) =>
        d.items.length === 0 ? <Card><EmptyState>No activity recorded for this customer.</EmptyState></Card> : (
          <Card className="flex flex-col gap-3 p-5">
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {d.items.map((e) => (
                <li key={e.id} className="flex items-start gap-3.5 text-[13px]">
                  <span aria-hidden="true" className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: dotColor(e) }} />
                  <time className="w-[130px] shrink-0 text-admin-muted" dateTime={e.createdAt}>{formatAuditTime(e.createdAt)}</time>
                  <div className="min-w-0">
                    <b className="font-semibold">{e.actionLabel}</b>
                    <div className="break-words text-admin-muted">{e.actorName}{e.reason ? ` · ${e.reason}` : ""}</div>
                  </div>
                </li>
              ))}
            </ol>
            {d.items.length < d.total ? <div><Btn onClick={() => setPages((p) => p + 1)}>Load more</Btn></div> : null}
          </Card>
        )
      }
    </Async>
  );
}

/* --------------------------------------------------------------- Status */

const OPTIONS: { to: CustomerStatus; title: string; desc: string }[] = [
  { to: "ACTIVE", title: "Keep active", desc: "No restriction" },
  { to: "DEBIT_FROZEN", title: "Debit freeze", desc: "Block all debits; credits allowed" },
  { to: "TOTAL_FROZEN", title: "Total freeze", desc: "Block all debits and credits" },
  { to: "CLOSED", title: "Close customer", desc: "Closes every account and blocks every card. Only possible when all balances are zero and nothing is outstanding." },
];
const CONFIRM_LABEL: Record<CustomerStatus, string> = { ACTIVE: "Restore access", DEBIT_FROZEN: "Apply freeze", TOTAL_FROZEN: "Apply total freeze", CLOSED: "Close customer" };

const ERROR_TEXT: Record<string, string> = {
  CUSTOMER_NOT_ACTIVATED: "This customer isn't activated yet, so their status can't be changed.",
  INVALID_TRANSITION: "That change isn't possible from the customer's current status.",
  CLOSE_BLOCKED: "This customer can't be closed yet.",
};

function StatusTab({ customer, onChanged }: { customer: AdminCustomer; onChanged: (c: AdminCustomer) => void }) {
  const { can } = useAdmin();
  const [sel, setSel] = useState<CustomerStatus | null>(null);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const frozen = customer.status === "DEBIT_FROZEN" || customer.status === "TOTAL_FROZEN";

  function disabledReason(to: CustomerStatus): string | null {
    if (customer.status === to) return null;
    if (to === "CLOSED" && customer.status !== "CLOSED" && customer.closeBlockers.length > 0) return "Resolve the items below before closing.";
    if (customer.allowedTransitions.includes(to)) return null;
    if (customer.status === "CLOSED") return "Closed customers can't be changed.";
    if (!customer.activated) return "This customer isn't activated yet.";
    if (to === "CLOSED") {
      if (!can("customers.close")) return "Your role can't close customers.";
      return customer.closeBlockers.length ? "Resolve the items below before closing." : "Not available right now.";
    }
    if (!can("customers.status")) return "Your role can't change this status.";
    return "Not available from the current status.";
  }

  async function apply() {
    if (!sel) return;
    setBusy(true);
    setApiError(null);
    setBlockers([]);
    try {
      const res: StatusChangeResult = await adminApi.changeCustomerStatus(customer.id, sel, reason.trim());
      onChanged(res);
      setDone(
        `Status changed to ${STATUS_LABEL[sel]}. It has been recorded in the audit log.` +
          (res.closed ? ` ${res.closed.accountsClosed} accounts closed, ${res.closed.cardsBlocked} cards blocked, ${res.closed.schedulesCancelled} scheduled transfers cancelled.` : ""),
      );
      setSel(null);
      setReason("");
    } catch (e) {
      if (e instanceof ApiError) {
        const code = e.code ?? (e.body as { code?: string } | undefined)?.code;
        if (e.status === 403) setApiError("Your role can't make this change.");
        else if (code === "CLOSE_BLOCKED") {
          setApiError(ERROR_TEXT.CLOSE_BLOCKED);
          const b = (e.body as { blockers?: { message: string }[] } | undefined)?.blockers ?? [];
          setBlockers(b.map((x) => x.message));
        } else setApiError((code && ERROR_TEXT[code]) || e.message);
      } else setApiError(errorMessage(e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  function submit() {
    setDone(null);
    setApiError(null);
    if (!sel) return setFormError("Choose an action.");
    if (!validReason(reason)) return setFormError("Enter a reason of 3 to 500 characters.");
    setFormError(null);
    if (sel === "CLOSED") setConfirm(true);
    else void apply();
  }

  return (
    <Card className="flex max-w-[720px] flex-col gap-3.5 p-6">
      <h2 className="m-0 text-[17px] font-semibold">Customer status management</h2>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-[13px] font-medium">Action</legend>
        {OPTIONS.map((o) => {
          const current = customer.status === o.to;
          const why = disabledReason(o.to);
          const disabled = current || why !== null;
          const title = o.to === "ACTIVE" && frozen ? "Restore access" : o.title;
          const id = `status-${o.to}`;
          return (
            <div key={o.to}>
              <label htmlFor={id} className={cx("flex items-start gap-2.5 rounded-[10px] border-[1.5px] p-3", sel === o.to ? "border-admin-blue bg-admin-selected" : "border-admin-border bg-white", disabled ? "opacity-75" : "cursor-pointer")}>
                <input id={id} type="radio" name="status-action" className="mt-1" disabled={disabled} checked={sel === o.to} onChange={() => { setSel(o.to); setFormError(null); setDone(null); }} />
                <span className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-[13px] font-semibold">{title}{current ? <StatusChip tone="neutral">Current</StatusChip> : null}</span>
                  <span className="text-[13px] text-admin-muted">{o.desc}</span>
                  {!current && why ? <span className="text-[12px] text-admin-fail-fg">{why}</span> : null}
                </span>
              </label>
              {o.to === "CLOSED" && customer.closeBlockers.length > 0 ? (
                <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 pl-2 text-[12px] text-admin-fail-fg" aria-label="Why this customer can't be closed">
                  {customer.closeBlockers.map((b) => <li key={b.code}>• {b.message}</li>)}
                </ul>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      <ReasonField label="Reason (visible in audit log)" value={reason} onChange={(v) => { setReason(v); setFormError(null); }} error={formError && formError.startsWith("Enter") ? formError : null} />
      {formError && !formError.startsWith("Enter") ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{formError}</p> : null}
      <div className="rounded-[10px] bg-admin-blue-soft px-3.5 py-3 text-[12px] text-admin-info-fg">This takes effect immediately and is recorded in the audit log with your name and role.</div>
      <div className="flex justify-end gap-2">
        <Btn size="lg" onClick={() => { setSel(null); setReason(""); setFormError(null); setApiError(null); }}>Cancel</Btn>
        <Btn size="lg" variant={sel === "ACTIVE" ? "primary" : "danger"} onClick={submit} disabled={busy}>{sel ? CONFIRM_LABEL[sel] : "Apply change"}</Btn>
      </div>
      {apiError ? (
        <div role="alert" className="flex flex-col gap-1 text-[13px] text-admin-fail-fg">
          <span>{apiError}</span>
          {blockers.map((b) => <span key={b}>• {b}</span>)}
        </div>
      ) : null}
      {done ? <div role="status" className="rounded-[10px] border border-[#B5E3CF] bg-admin-ok-bg px-3.5 py-3 text-[13px] text-admin-ok-fg">{done}</div> : null}
      {confirm ? (
        <Modal title={`Close ${customer.name}? This cannot be undone.`} onClose={() => setConfirm(false)}>
          <p className="m-0 mb-4 text-[13px] text-admin-muted">Every account will be closed and every card blocked. The reason is recorded in the audit log.</p>
          <div className="flex justify-end gap-2">
            <Btn size="lg" onClick={() => setConfirm(false)}>Cancel</Btn>
            <Btn size="lg" variant="danger" onClick={apply} disabled={busy}>Close customer</Btn>
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}

