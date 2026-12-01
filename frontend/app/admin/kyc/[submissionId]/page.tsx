"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import type { KycDetail } from "@/lib/admin-types";
import { Async, Btn, Card, KeyValueList, KycChip, Modal, ReasonField, RequirePerms, StatusChip, errorMessage, linkCls, useAsync, validReason } from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { formatAge, formatIst } from "@/components/admin/format";

export default function KycReviewPage({ params }: { params: { submissionId: string } }) {
  return (
    <RequirePerms any={["kyc.review"]}>
      <Review id={params.submissionId} />
    </RequirePerms>
  );
}

function Review({ id }: { id: string }) {
  const state = useAsync(() => adminApi.kyc(id), [id]);
  const [detail, setDetail] = useState<KycDetail | null>(null);
  useEffect(() => { if (state.data) setDetail(state.data); }, [state.data]);
  return <Async state={{ ...state, data: detail ?? state.data }}>{(d) => <Body d={d} onChange={setDetail} />}</Async>;
}

const PRESETS = [
  "Name mismatch between PAN and Aadhaar",
  "Document tampered",
  "Face match below threshold",
  "Other (describe below)",
];

function pick(obj: Record<string, unknown>, re: RegExp): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => re.test(k)));
}

type DocTab = "pan" | "aadhaar" | "address" | "nominee";

function Body({ d, onChange }: { d: KycDetail; onChange: (d: KycDetail) => void }) {
  const { can } = useAdmin();
  const reviewable = d.status === "PENDING_REVIEW" || d.status === "ADDITIONAL_INFO_REQUESTED";
  const [docTab, setDocTab] = useState<DocTab>("pan");
  const [modal, setModal] = useState<"reject" | "info" | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hours = Math.floor((Date.now() - new Date(d.submittedAt).getTime()) / 3_600_000);
  const sub = `Submitted ${formatIst(d.submittedAt)}${hours >= 0 ? ` · in queue ${formatAge(hours)}` : ""}`;
  const chip = d.status === "PENDING_REVIEW" ? <StatusChip large tone="warn">Manual review</StatusChip> : d.status === "APPROVED" ? <StatusChip large tone="ok">Approved</StatusChip> : d.status === "REJECTED" ? <StatusChip large tone="fail">Rejected</StatusChip> : d.status === "ADDITIONAL_INFO_REQUESTED" ? <StatusChip large tone="warn">Info requested</StatusChip> : <KycChip status={d.status} />;

  const docs = d.documents ?? {};
  const panData = pick(docs, /pan/i);
  const aadhaarData = pick(docs, /aadh?aar/i);
  const hasSplit = Object.keys(panData).length + Object.keys(aadhaarData).length > 0;
  const panel: Record<string, unknown> | null =
    docTab === "pan" ? (hasSplit ? panData : docs) : docTab === "aadhaar" ? (hasSplit ? aadhaarData : {}) : docTab === "address" ? d.address : d.nominee;

  async function run(fn: () => Promise<KycDetail>, message: (r: KycDetail) => string) {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      onChange(r);
      setOutcome(message(r));
      setModal(null);
      setNote("");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      setError(code === "INVALID_STATE" ? "This submission has already been decided or is no longer open for review." : errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const tabBtn = (k: DocTab, label: string) => (
    <button key={k} type="button" aria-pressed={docTab === k} onClick={() => setDocTab(k)} className={`h-8 rounded-md border px-2.5 text-[12px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-blue ${docTab === k ? "border-admin-blue bg-admin-selected text-admin-blue-ink" : "border-admin-input-border bg-white text-admin-ink-2"}`}>{label}</button>
  );

  return (
    <>
      <div className="text-[13px]"><Link href="/admin/kyc" className={linkCls}>← KYC &amp; Compliance</Link></div>
      <Card className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <div>
          <h1 className="m-0 text-[18px] font-semibold">{d.customer.name} · {d.customer.customerNumber ?? "No customer number"}</h1>
          <p className="m-0 mt-1 text-[13px] text-admin-muted">{sub}</p>
        </div>
        {chip}
      </Card>
      <div className="grid items-start gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-3 p-4">
            <h2 className="m-0 text-[15px] font-semibold">Declared documents</h2>
            <p className="m-0 text-[12px] text-admin-muted">Sample data only. Nothing is verified against a real source.</p>
            <div role="group" aria-label="Document" className="flex flex-wrap gap-1.5">
              {tabBtn("pan", "PAN card")}
              {tabBtn("aadhaar", "Aadhaar")}
              {tabBtn("address", "Address")}
              {tabBtn("nominee", "Nominee")}
            </div>
            <div aria-live="polite">{panel === null ? <p className="m-0 text-[13px] text-admin-muted">No nominee declared.</p> : <KeyValueList data={panel} />}</div>
            <details className="text-[13px]"><summary className="cursor-pointer font-semibold text-admin-ink">Applicant details</summary><div className="mt-2"><KeyValueList data={d.personalInfo} /></div></details>
          </Card>
          <Card className="flex flex-col gap-2 p-5">
            <h2 className="m-0 text-[15px] font-semibold">Previous submissions</h2>
            {d.previousSubmissions.length === 0 ? <p className="m-0 text-[13px] text-admin-muted">No earlier submissions.</p> : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                {d.previousSubmissions.map((p) => (
                  <li key={p.id} className="flex flex-col gap-0.5 border-b border-admin-divider pb-2 last:border-0">
                    <span className="flex items-center gap-2"><KycChip status={p.status} /> <span className="text-admin-muted">Submitted {formatIst(p.submittedAt)}</span></span>
                    {p.reviewerNote ? <span>Note: {p.reviewerNote}</span> : null}
                    {can("kyc.review") ? <Link href={`/admin/kyc/${p.id}`} className={linkCls}>Open</Link> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card className="flex min-w-0 flex-col gap-2.5 p-5">
          <h2 className="m-0 text-[15px] font-semibold">Automated checks</h2>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {d.checks.map((c) => (
              <li key={c.code} className="flex flex-col gap-0.5 border-b border-admin-divider pb-2.5 text-[13px] last:border-0">
                <div className="flex justify-between"><span className="font-medium">{c.label}</span><b className="font-semibold" style={{ color: c.passed ? "#0E6B4C" : "#A52422" }}>{c.passed ? "PASS" : "FAIL"}</b></div>
                {c.reason ? <span className="text-[12px] text-admin-muted">{c.reason}</span> : null}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-col gap-1.5 text-[13px]">
            <h3 className="m-0 mb-1 text-[15px] font-semibold">Screening</h3>
            <div className="flex justify-between"><span>Face match</span><b className="font-semibold" style={{ color: d.autoChecks && d.autoChecks.faceMatchPercent >= 80 ? "#0E6B4C" : "#8A4108" }}>{d.autoChecks ? `${d.autoChecks.faceMatchPercent}%` : "—"}</b></div>
            <div className="flex justify-between gap-3"><span>Risk flags</span><b className="text-right font-semibold" style={{ color: d.autoChecks && d.autoChecks.riskFlags.length ? "#8A4108" : "#0E6B4C" }}>{d.autoChecks && d.autoChecks.riskFlags.length ? d.autoChecks.riskFlags.join(", ") : "None"}</b></div>
          </div>
          {d.reviewerNote ? <div className="rounded-lg bg-admin-canvas px-3 py-2.5 text-[13px]"><b className="font-semibold">Reviewer note:</b> {d.reviewerNote}{d.reviewedBy ? ` (${d.reviewedBy.name})` : ""}</div> : null}
          {outcome ? (
            <div role="status" className={`rounded-[10px] border p-3 text-[13px] text-admin-ink ${d.status === "REJECTED" ? "border-[#F5C2C1] bg-admin-fail-bg" : "border-[#B5E3CF] bg-admin-ok-bg"}`}>{outcome}</div>
          ) : reviewable ? (
            <div className="flex flex-col gap-3">
              <ReasonField id="kyc-approve-note" label="Note (optional)" value={note} onChange={setNote} min={0} rows={2} hint="Up to 500 characters" />
              <div className="flex flex-wrap gap-2">
                <Btn size="xl" className="flex-1" variant="dangerOutline" disabled={busy} onClick={() => { setNote(""); setError(null); setModal("reject"); }}>Reject</Btn>
                <Btn size="xl" className="flex-1" disabled={busy} onClick={() => { setNote(""); setError(null); setModal("info"); }}>Request more information</Btn>
                <Btn size="xl" className="flex-1" variant="success" disabled={busy} onClick={() => void run(() => adminApi.kycApprove(d.submissionId, note.trim() || undefined), (r) => `KYC approved. ${r.customer.name}'s account activation was recalculated.`)}>Approve KYC</Btn>
              </div>
              {error && !modal ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{error}</p> : null}
            </div>
          ) : (
            <p className="m-0 text-[13px] text-admin-muted">This submission is {d.status === "APPROVED" ? "approved" : d.status === "REJECTED" ? "rejected" : "closed"}. No further action is available.</p>
          )}
        </Card>
      </div>
      {modal === "reject" ? (
        <DecisionModal
          title={`Reject KYC for ${d.customer.name}?`}
          presets
          confirmLabel="Reject KYC"
          confirmVariant="danger"
          footnote="The customer is notified and can resubmit. This decision is logged."
          busy={busy}
          error={error}
          onClose={() => setModal(null)}
          onConfirm={(text) => run(() => adminApi.kycReject(d.submissionId, text), () => "KYC rejected.")}
        />
      ) : null}
      {modal === "info" ? (
        <DecisionModal
          title={`Request more information from ${d.customer.name}`}
          confirmLabel="Send request"
          confirmVariant="primary"
          footnote="The customer is asked to update their submission. This decision is logged."
          busy={busy}
          error={error}
          onClose={() => setModal(null)}
          onConfirm={(text) => run(() => adminApi.kycRequestInfo(d.submissionId, text), () => "More information requested from the customer.")}
        />
      ) : null}
    </>
  );
}

function DecisionModal({ title, presets, confirmLabel, confirmVariant, footnote, busy, error, onClose, onConfirm }: { title: string; presets?: boolean; confirmLabel: string; confirmVariant: "danger" | "primary"; footnote: string; busy: boolean; error: string | null; onClose: () => void; onConfirm: (text: string) => void }) {
  const [preset, setPreset] = useState(presets ? PRESETS[0] : "");
  const [text, setText] = useState(presets ? PRESETS[0] : "");
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {presets ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="kyc-preset" className="text-[13px] font-medium">Reason</label>
            <select id="kyc-preset" value={preset} onChange={(e) => { setPreset(e.target.value); setText(e.target.value.startsWith("Other") ? "" : e.target.value); }} className="h-10 w-full rounded-lg border border-admin-input-border bg-white px-2.5 text-[13px]">
              {PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        ) : null}
        <ReasonField id="kyc-decision-text" label={presets ? "Details" : "Note to the customer"} value={text} onChange={(v) => { setText(v); setErr(null); }} error={err} />
        <p className="m-0 text-[13px] text-admin-muted">{footnote}</p>
        {error ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Btn size="lg" onClick={onClose}>Cancel</Btn>
          <Btn size="lg" variant={confirmVariant} disabled={busy} onClick={() => (validReason(text) ? onConfirm(text.trim()) : setErr("Enter 3 to 500 characters."))}>{confirmLabel}</Btn>
        </div>
      </div>
    </Modal>
  );
}
