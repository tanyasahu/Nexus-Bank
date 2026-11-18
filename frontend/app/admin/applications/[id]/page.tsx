"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import type { AdminApplication } from "@/lib/admin-types";
import { Async, Btn, Card, ReasonField, RequirePerms, errorMessage, linkCls, useAsync, validReason } from "@/components/admin/ui";
import { AppStatusChip, scoreColor } from "@/components/admin/applications";
import { useAdmin } from "@/components/admin/provider";
import { formatIst, formatMoney, formatRate } from "@/components/admin/format";

export default function ApplicationReviewPage({ params }: { params: { id: string } }) {
  return (
    <RequirePerms any={["loans.approve", "cards.approve"]}>
      <Review id={params.id} />
    </RequirePerms>
  );
}

const ERRORS: Record<string, string> = {
  INVALID_STATE: "This application was already decided, or isn't in a state that allows this.",
  NOTE_REQUIRED: "A credit note of 3 to 500 characters is required.",
  LIMIT_OUT_OF_RANGE: "The credit limit must be between ₹30,000 and ₹10,00,000.",
  LIMIT_STEP: "The credit limit must be in steps of ₹10,000.",
  DISBURSAL_ACCOUNT_UNAVAILABLE: "The customer's disbursal account can't receive funds right now.",
  CARD_EXISTS: "This customer already has this card.",
  CUSTOMER_RESTRICTED: "This customer has a restriction on their account, so the application can't be approved. You can still decline it.",
};

const LIMIT_MIN = 30_000_00;
const LIMIT_MAX = 10_00_000_00;
const LIMIT_STEP = 10_000_00;

function Review({ id }: { id: string }) {
  const state = useAsync(() => adminApi.application(id), [id]);
  const [app, setApp] = useState<AdminApplication | null>(null);
  useEffect(() => { if (state.data) setApp(state.data); }, [state.data]);
  return (
    <Async state={{ ...state, data: app ?? state.data }}>
      {(a) => <ReviewBody a={a} onChange={setApp} />}
    </Async>
  );
}

function Row({ k, v, tone }: { k: string; v: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-admin-divider py-2 text-[13px] last:border-0">
      <span>{k}</span>
      <b className="text-right font-semibold" style={tone ? { color: tone } : undefined}>{v}</b>
    </div>
  );
}

function ReviewBody({ a, onChange }: { a: AdminApplication; onChange: (a: AdminApplication) => void }) {
  const { can } = useAdmin();
  const isCard = a.type === "CREDIT_CARD";
  const decided = a.status === "APPROVED" || a.status === "DECLINED" || a.status === "DISBURSED";
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [limit, setLimit] = useState(a.recommendedLimitPaise ?? LIMIT_MIN);
  const [pending, setPending] = useState<"approve" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const overrides = (d: "approve" | "decline") => (d === "approve" ? a.recommendation !== "APPROVE" : a.recommendation !== "DECLINE");

  async function run(fn: () => Promise<AdminApplication>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
      setPending(null);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      setError((code && ERRORS[code]) || errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function decide(d: "approve" | "decline") {
    if (!validReason(note)) return setNoteError("Enter a credit note of 3 to 500 characters.");
    setNoteError(null);
    if (overrides(d) && pending !== d) return setPending(d);
    void run(() => (d === "approve" ? adminApi.approveApplication(a.id, { note: note.trim(), ...(isCard ? { creditLimitPaise: limit } : {}) }) : adminApi.declineApplication(a.id, note.trim())));
  }

  const summary = [
    !isCard && a.amountPaise ? `${a.productName} ${formatMoney(a.amountPaise)}` : a.productName,
    !isCard && a.tenureMonths ? `${a.tenureMonths} months` : null,
    a.rateBps !== null ? formatRate(a.rateBps) : null,
    `submitted ${formatIst(a.submittedAt)}`,
  ].filter(Boolean).join(" · ");
  const recTone = a.recommendation === "APPROVE" ? "bg-admin-ok-bg text-admin-ok-fg" : a.recommendation === "REFER" ? "bg-admin-warn-bg text-admin-warn-fg" : "bg-admin-fail-bg text-admin-fail-fg";
  const recLabel = a.recommendation === "APPROVE" ? "Approve" : a.recommendation === "REFER" ? "Refer" : "Decline";
  const decidedAt = a.timeline.find((t) => t.status === "APPROVED" || t.status === "DECLINED" || t.status === "DISBURSED");

  return (
    <>
      <div className="text-[13px]"><Link href={isCard ? "/admin/cards?tab=applications" : "/admin/loans?tab=applications"} className={linkCls}>← Applications</Link></div>
      <Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-[18px]">
        <div>
          <h1 className="m-0 text-[18px] font-semibold">{a.reference} · {a.customer.name}</h1>
          <p className="m-0 mt-1 text-[13px] text-admin-muted">{summary}</p>
        </div>
        <AppStatusChip large status={a.status} />
      </Card>
      <div className="grid items-start gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
        <Card className="flex flex-col gap-2.5 p-5">
          <h2 className="m-0 mb-1 text-[15px] font-semibold">Eligibility assessment</h2>
          <div>
            <Row k="Age" v={`${a.ageYears} years`} />
            <Row k="Declared monthly income" v={formatMoney(a.monthlyIncomePaise)} />
            <Row k="Sandbox score" v={a.sandboxScore} tone={scoreColor(a.sandboxScore)} />
            <Row k={isCard ? "FOIR" : "FOIR incl. this EMI"} v={a.foirBps === null ? "—" : `${(a.foirBps / 100).toFixed(0)}%`} />
            <Row k="Existing EMIs" v={formatMoney(a.existingEmiPaise)} />
          </div>
          <div className={`rounded-lg px-3 py-2.5 text-[13px] font-medium ${recTone}`}>
            <b>Auto-recommendation: {recLabel}</b>
            {a.recommendationReasons.length ? (
              <ul className="m-0 mt-1 list-disc pl-4">{a.recommendationReasons.map((r) => <li key={r}>{r}</li>)}</ul>
            ) : null}
          </div>
        </Card>
        <Card className="flex flex-col gap-2.5 p-5">
          <h2 className="m-0 mb-1 text-[15px] font-semibold">Applicant</h2>
          <div>
            <Row k="Customer" v={can("customers.view") ? <Link href={`/admin/customers/${a.customer.id}`} className={linkCls}>{a.customer.name}</Link> : a.customer.name} />
            <Row k="Customer ID" v={a.customer.customerNumber ?? "—"} />
            <Row k="Employment type" v={a.employmentType ? a.employmentType.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "—"} />
            <Row k="Monthly income" v={formatMoney(a.monthlyIncomePaise)} />
            {!isCard ? <Row k="Disbursal account" v={a.disbursalAccountMasked ?? "—"} /> : null}
            <Row k="Channel" v={a.channel === "PRE_APPROVED" ? "Pre-approved offer" : "Standard"} />
          </div>
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h3 className="m-0 text-[15px] font-semibold">Decision</h3>
          <ol className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
            {a.timeline.map((t) => (
              <li key={t.status} className="flex justify-between gap-3">
                <span className="font-medium">{t.status === "SUBMITTED" ? "Submitted" : t.status === "UNDER_REVIEW" ? "Under review" : t.status === "DECLINED" ? "Declined" : t.status === "APPROVED" ? "Approved" : "Disbursed"}</span>
                <span className="text-admin-muted">{formatIst(t.at)}{decidedAt && t.status === decidedAt.status && a.decidedBy ? ` · ${a.decidedBy.name}` : ""}</span>
              </li>
            ))}
          </ol>
          {decided ? (
            <div role="status" className={`rounded-[10px] border p-3 text-[13px] text-admin-ink ${a.status === "DECLINED" ? "border-[#F5C2C1] bg-[#FFF8F8]" : "border-[#B5E3CF] bg-admin-ok-bg"}`}>
              <b>{a.status === "DECLINED" ? "Declined." : isCard ? "Approved. The card was issued." : `Approved. The loan was disbursed to ${a.disbursalAccountMasked ?? "the customer's account"}.`}</b>
              <div className="mt-1">{a.decidedBy ? `Decided by ${a.decidedBy.name} (${a.decidedBy.role}).` : null}</div>
              {a.decisionNote ? <div>Note: {a.decisionNote}</div> : null}
              {a.overridden ? <div className="font-semibold">Recorded as an override of the auto-recommendation.</div> : null}
              {isCard && a.approvedLimitPaise ? <div>Credit limit {formatMoney(a.approvedLimitPaise)}.</div> : null}
            </div>
          ) : (
            <>
              <ReasonField label="Credit note" value={note} onChange={(v) => { setNote(v); setNoteError(null); setPending(null); }} error={noteError} />
              {isCard ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="credit-limit" className="text-[13px] font-medium">Credit limit</label>
                  <div className="flex items-center gap-2">
                    <Btn size="md" aria-label="Decrease credit limit" disabled={limit <= LIMIT_MIN} onClick={() => setLimit((l) => Math.max(LIMIT_MIN, l - LIMIT_STEP))}>−</Btn>
                    <output id="credit-limit" aria-live="polite" className="min-w-[110px] text-center text-[16px] font-semibold">{formatMoney(limit)}</output>
                    <Btn size="md" aria-label="Increase credit limit" disabled={limit >= LIMIT_MAX} onClick={() => setLimit((l) => Math.min(LIMIT_MAX, l + LIMIT_STEP))}>+</Btn>
                  </div>
                  <span className="text-[12px] text-admin-muted">₹30,000 to ₹10,00,000 in steps of ₹10,000.</span>
                </div>
              ) : null}
              {pending && overrides(pending) ? (
                <div role="alert" className="rounded-lg bg-admin-warn-bg px-3 py-2.5 text-[12px] text-admin-warn-fg">
                  This goes against the auto-recommendation. It will be recorded as an override. Press the button again to confirm.
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {a.status === "SUBMITTED" ? <Btn size="xl" className="flex-1" disabled={busy} onClick={() => void run(() => adminApi.startReview(a.id))}>Start review</Btn> : null}
                <Btn size="xl" className="flex-1" variant="dangerOutline" disabled={busy} onClick={() => decide("decline")}>{pending === "decline" ? "Confirm decline" : "Decline"}</Btn>
                <Btn size="xl" className="flex-1" variant="success" disabled={busy} onClick={() => decide("approve")}>{pending === "approve" ? "Confirm approve" : "Approve"}</Btn>
              </div>
              {error ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{error}</p> : null}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
