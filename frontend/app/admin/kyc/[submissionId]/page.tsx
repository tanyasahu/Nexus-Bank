"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, getStoredAdminId, type AdminSubmissionDetail } from "@/lib/api";
import { AdminShell } from "@/components/shared/admin-shell";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Action = "approve" | "reject" | "request-info" | null;

export default function AdminKycReviewPage({ params }: { params: { submissionId: string } }) {
  const router = useRouter();
  const [submission, setSubmission] = useState<AdminSubmissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<Action>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api.admin
      .getSubmission(params.submissionId)
      .then(setSubmission)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not load this submission."));
  }, [params.submissionId]);

  async function handleDecision(action: Exclude<Action, null>) {
    if (!getStoredAdminId()) {
      setError("No admin identity set. Sign in again.");
      return;
    }
    if ((action === "reject" || action === "request-info") && !note.trim()) {
      setError(action === "reject" ? "A rejection reason is required." : "A note is required.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (action === "approve") await api.admin.approve(params.submissionId, note || undefined);
      if (action === "reject") await api.admin.reject(params.submissionId, note);
      if (action === "request-info") await api.admin.requestInfo(params.submissionId, note);
      router.push("/admin/kyc");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not record this decision.");
    } finally {
      setSubmitting(false);
    }
  }

  if (error && !submission) {
    return (
      <AdminShell>
        <p className="text-small text-error">{error}</p>
      </AdminShell>
    );
  }

  if (!submission) {
    return (
      <AdminShell>
        <p className="text-small text-slate-600">Loading…</p>
      </AdminShell>
    );
  }

  const reviewable = submission.status === "PENDING_REVIEW" || submission.status === "ADDITIONAL_INFO_REQUESTED";

  return (
    <AdminShell>
      <div className="mb-6">
        <h1 className="text-h1 text-deep-navy">KYC submission {submission.id.slice(0, 8)}</h1>
        <p className="text-small text-slate-600 mt-1">Status: {submission.status.replace(/_/g, " ")}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardContent className="p-6 space-y-3">
              <h2 className="text-h2 text-ink-900">Submitted information</h2>
              <p className="text-small text-slate-600">
                Sample data only — Phase 1 never performs real document/identity verification (SOW §7).
              </p>
              <JsonFields title="Personal information" data={submission.personalInfo} />
              <JsonFields title="Address" data={submission.address} />
              <JsonFields title="Documents" data={submission.documents} />
              {submission.nominee && <JsonFields title="Nominee" data={submission.nominee} />}
            </CardContent>
          </Card>

          {submission.autoChecks && (
            <Card>
              <CardContent className="p-6 space-y-3">
                <h2 className="text-h2 text-ink-900">
                  Simulated auto-checks — {submission.autoChecks.passed} of {submission.autoChecks.total} passed
                </h2>
                <p className="text-small text-slate-600">
                  Advisory only (ADR-0007) — these never approve or reject on their own.
                </p>
                {submission.autoChecks.failures.length > 0 && (
                  <ul className="text-small text-error space-y-1">
                    {submission.autoChecks.failures.map((f) => (
                      <li key={f.check}>• {f.reason}</li>
                    ))}
                  </ul>
                )}
                {submission.autoChecks.riskFlags.length > 0 && (
                  <ul className="text-small text-warning space-y-1">
                    {submission.autoChecks.riskFlags.map((flag) => (
                      <li key={flag}>⚑ {flag}</li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {submission.reviewerNote && (
            <Card>
              <CardContent className="p-6">
                <h2 className="text-h2 text-ink-900 mb-2">Previous reviewer note</h2>
                <p className="text-small text-ink-900">{submission.reviewerNote}</p>
                <p className="text-small text-slate-600 mt-1">
                  {submission.reviewedBy} · {submission.reviewedAt && new Date(submission.reviewedAt).toLocaleString()}
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        <div>
          <Card>
            <CardContent className="p-6 space-y-4">
              <h2 className="text-h2 text-ink-900">Decision</h2>
              {!reviewable ? (
                <p className="text-small text-slate-600">
                  This submission is already {submission.status.toLowerCase().replace(/_/g, " ")} — no further
                  action available.
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="note">Note / reason</Label>
                    <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                  {error && <p className="text-small text-error">{error}</p>}
                  <div className="space-y-2">
                    <Button
                      className="w-full"
                      onClick={() => handleDecision("approve")}
                      loading={submitting && activeAction === "approve"}
                      disabled={submitting}
                      onMouseDown={() => setActiveAction("approve")}
                    >
                      Approve
                    </Button>
                    <Button
                      className="w-full"
                      variant="secondary"
                      onClick={() => handleDecision("request-info")}
                      loading={submitting && activeAction === "request-info"}
                      disabled={submitting}
                      onMouseDown={() => setActiveAction("request-info")}
                    >
                      Request more info
                    </Button>
                    <Button
                      className="w-full"
                      variant="danger"
                      onClick={() => handleDecision("reject")}
                      loading={submitting && activeAction === "reject"}
                      disabled={submitting}
                      onMouseDown={() => setActiveAction("reject")}
                    >
                      Reject
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}

function JsonFields({ title, data }: { title: string; data: Record<string, unknown> }) {
  const entries = Object.entries(data ?? {});
  return (
    <div>
      <h3 className="text-small font-semibold text-ink-900 mt-4">{title}</h3>
      {entries.length === 0 ? (
        <p className="text-small text-slate-600">Not provided.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 mt-1">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-small text-slate-600">{key}</dt>
              <dd className="text-small text-ink-900">{String(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
