"use client";

import { adminApi } from "@/lib/admin-api";
import type { AdminJournalDetail } from "@/lib/admin-types";
import { Async, DataTable, Drawer, DlGrid, PaymentChip, StatusChip, linkCls, useAsync } from "./ui";
import { formatClock, formatIst, formatMoney } from "./format";
import { useAdmin } from "./provider";

export const KIND_LABEL: Record<string, string> = { TRANSFER: "Transfer", UPI: "UPI", BILL: "Bill", CARD_BILL: "Card bill" };
export const MODE_LABEL: Record<string, string> = { INTERNAL: "Internal", NEFT: "NEFT", IMPS: "IMPS", RTGS: "RTGS", UPI: "UPI", BILLPAY: "Bill pay" };

function Postings({ j }: { j: AdminJournalDetail }) {
  return (
    <section aria-label="Postings" className="flex flex-col gap-2">
      <h3 className="m-0 text-[14px] font-semibold">Postings</h3>
      <DataTable
        label="Posting lines"
        minWidth={420}
        rows={j.postings}
        rowKey={(p) => p.id}
        empty="No postings."
        columns={[
          { key: "acc", header: "Account", render: (p) => <span className="font-medium">{p.account.label}</span> },
          { key: "nar", header: "Narration", render: (p) => p.narration },
          { key: "amt", header: "Amount", align: "right", render: (p) => <span className={p.amountPaise < 0 ? "text-admin-fail-fg" : "text-admin-ok-fg"}>{formatMoney(p.amountPaise)}</span> },
          { key: "bal", header: "Balance after", align: "right", render: (p) => formatMoney(p.balanceAfterPaise) },
        ]}
      />
      <p className="m-0 text-[12px] text-admin-muted">{j.balanced ? "Postings sum to ₹0." : `Postings do not balance: sum ${formatMoney(j.sumPaise)}.`}</p>
    </section>
  );
}

export function PaymentDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const state = useAsync(() => adminApi.payment(id), [id]);
  const p = state.data;
  return (
    <Drawer title={p?.reference ?? "Payment"} kicker={p ? `${p.mode} · ${KIND_LABEL[p.kind] ?? p.kind}` : "Payment"} onClose={onClose}>
      <Async state={state} inline>
        {(d) => (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 rounded-[10px] bg-admin-canvas p-4">
              <span className="text-[26px] font-semibold">{formatMoney(d.amountPaise)}</span>
              <PaymentChip large status={d.status} />
            </div>
            <DlGrid
              rows={[
                ["Customer", d.customer.name + (d.customer.customerNumber ? ` · ${d.customer.customerNumber}` : "")],
                ["Payee", d.payeeName],
                ["Initiated", formatIst(d.createdAt)],
                ["Completed", formatIst(d.completedAt)],
                ["Method", MODE_LABEL[d.mode] ?? d.mode],
                ["UTR", d.utr ?? "—"],
                ...(d.status === "FAILED" ? ([["Reason", d.failureReason ?? d.failureCode ?? "—"]] as [string, string][]) : []),
                ["Fee", formatMoney(d.feePaise)],
                ["Remarks", d.remarks ?? "—"],
              ]}
            />
            {d.journal ? <Postings j={d.journal} /> : null}
            <section aria-label="Audit history" className="flex flex-col gap-2">
              <h3 className="m-0 mt-1 text-[14px] font-semibold">Audit history</h3>
              {d.audit.length === 0 ? <p className="m-0 text-[13px] text-admin-muted">No audit entries.</p> : (
                <ol className="m-0 list-none p-0 text-[13px]">
                  {d.audit.map((a) => (
                    <li key={a.id} className="flex gap-3 border-b border-admin-divider py-2">
                      <time className="w-[70px] shrink-0 text-admin-muted" dateTime={a.createdAt} title={formatIst(a.createdAt, true)}>{formatClock(a.createdAt, true)}</time>
                      <span><b className="font-semibold">{a.actionLabel}</b><br /><span className="text-admin-muted">{a.actorName}</span></span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </Async>
    </Drawer>
  );
}

export function LedgerDrawer({ id, onClose, onOpenPayment }: { id: string; onClose: () => void; onOpenPayment?: (paymentId: string) => void }) {
  const { can } = useAdmin();
  const state = useAsync(() => adminApi.journal(id), [id]);
  const j = state.data;
  return (
    <Drawer title={j?.reference ?? "Ledger entry"} kicker={j ? j.type.replace(/_/g, " ") : "Ledger entry"} onClose={onClose}>
      <Async state={state} inline>
        {(d) => (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 rounded-[10px] bg-admin-canvas p-4">
              <span className="text-[26px] font-semibold">{formatMoney(d.amountPaise)}</span>
              {d.balanced ? <StatusChip large tone="ok">Balanced</StatusChip> : <StatusChip large tone="fail">Unbalanced</StatusChip>}
            </div>
            <DlGrid
              rows={[
                ["Description", d.description],
                ["Value date", d.valueDate],
                ["Created", formatIst(d.createdAt)],
                ["Customers", d.customers.length ? d.customers.map((c) => c.name).join(", ") : "—"],
                ["Payment", d.payment ? (onOpenPayment && can("transactions.view") ? (
                  <button type="button" className={linkCls} onClick={() => onOpenPayment(d.payment!.id)}>{d.payment.reference}</button>
                ) : d.payment.reference) : "—"],
              ]}
            />
            <Postings j={d} />
          </div>
        )}
      </Async>
    </Drawer>
  );
}

