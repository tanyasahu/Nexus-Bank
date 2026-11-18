"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, type KycStatusResponse } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ICON, Icon, Notice, primaryButtonClass } from "@/components/onboarding/ui";

/**
 * Multi-status onboarding view: email / mobile / KYC / activation, each
 * tracked independently (business-requirements.md Decision 3,
 * technical-design.md §7 /onboarding/status and /profile#kyc-status).
 * Styled as the design's review rows (Onboarding.dc.html "Review and
 * submit"): title, detail, and an action on the right.
 *
 * Access is never gated client-side; a 401/403 from GET /kyc/status means
 * "please sign in", not "you're not activated" (ADR-0003).
 */

type Tone = "success" | "pending" | "failed" | "processing";

const PILL: Record<Tone, string> = {
  success: "bg-[#E7F6EF] text-[#0E6B4C]",
  pending: "bg-[#FEF3E2] text-[#8A4B00]",
  failed: "bg-[#FDECEC] text-[#A52422]",
  processing: "bg-[#EEF2FF] text-royal-blue-ink",
};
const DOT: Record<Tone, string> = {
  success: "border-success bg-success text-white",
  pending: "border-[#CBD3E1] bg-white text-slate-600",
  failed: "border-error bg-error text-white",
  processing: "border-royal-blue bg-royal-blue text-white",
};

function StatusPill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className={cn("inline-flex items-center rounded-pill px-2.5 py-0.5 text-[0.75rem] font-semibold", PILL[tone])}>
      {label}
    </span>
  );
}

function kycTone(status: KycStatusResponse["kycStatus"]): { label: string; tone: Tone; detail: string } {
  switch (status) {
    case "APPROVED":
      return { label: "Approved", tone: "success", detail: "Your identity checks are complete." };
    case "REJECTED":
      return { label: "Rejected", tone: "failed", detail: "Your application wasn't approved. You can correct it and resubmit." };
    case "PENDING_REVIEW":
      return { label: "Pending review", tone: "pending", detail: "Submitted. A NEXUS reviewer is checking your details." };
    case "ADDITIONAL_INFO_REQUESTED":
      return { label: "Additional info requested", tone: "pending", detail: "The reviewer needs a few changes before approving." };
    case "IN_PROGRESS":
      return { label: "In progress", tone: "processing", detail: "Your answers are saved. Pick up where you left off." };
    default:
      return { label: "Not started", tone: "pending", detail: "Personal details, address, documents and nominee. About 6 minutes." };
  }
}

const LAST_FORM_STEP = 5;

/** Where the KYC button sends the customer: the step after the last one saved (ADR-0006 resume). */
function kycAction(status: KycStatusResponse): { label: string; step: number } | null {
  switch (status.kycStatus) {
    case "NOT_STARTED":
      return { label: "Start KYC", step: 1 };
    case "IN_PROGRESS": {
      const saved = Number(status.latestKycSubmission?.step) || 0;
      return { label: "Continue KYC", step: Math.min(saved + 1, LAST_FORM_STEP) };
    }
    case "ADDITIONAL_INFO_REQUESTED":
      // Start from the top so the customer can review every answer against the reviewer's note.
      return { label: "Update & resubmit", step: 1 };
    case "REJECTED":
      return { label: "Resubmit", step: 1 };
    default:
      return null;
  }
}

const actionLink =
  "flex min-h-[2.5rem] flex-none items-center rounded-[10px] border border-[#CBD3E1] bg-white px-3.5 text-[0.8125rem] font-semibold text-ink-900 no-underline hover:bg-canvas";

function Row({
  n,
  title,
  detail,
  pill,
  tone,
  children,
}: {
  n: number;
  title: string;
  detail: string;
  pill: string;
  tone: Tone;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-divider py-4 last:border-b-0">
      <span
        aria-hidden="true"
        className={cn(
          "flex h-[1.75rem] w-[1.75rem] flex-none items-center justify-center rounded-full border-[1.5px] text-[0.75rem] font-bold",
          DOT[tone]
        )}
      >
        {tone === "success" ? "✓" : tone === "failed" ? "!" : n}
      </span>
      <div className="min-w-0 flex-[1_1_12rem]">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-[0.9375rem] font-semibold text-ink-900">{title}</h2>
          <StatusPill label={pill} tone={tone} />
        </div>
        <p className="m-0 mt-0.5 text-[0.8125rem] text-slate-600">{detail}</p>
      </div>
      {children}
    </li>
  );
}

export function OnboardingStatusView() {
  const [status, setStatus] = useState<KycStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.kyc
      .status()
      .then((res) => {
        if (!cancelled) setStatus(res);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setAuthRequired(true);
          return;
        }
        setError(err instanceof ApiError ? err.message : "Could not load your status.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <p className="text-small text-slate-600" role="status">
        Loading your status…
      </p>
    );
  }

  if (authRequired) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="m-0 text-body text-ink-900">Sign in to see your onboarding status.</p>
        <Link href="/login" className={primaryButtonClass}>
          Sign in
        </Link>
      </div>
    );
  }

  if (error || !status) {
    return (
      <Notice tone="error" role="alert">
        {error ?? "Something went wrong."}
      </Notice>
    );
  }

  const kyc = kycTone(status.kycStatus);
  const kycNext = kycAction(status);
  const note = status.latestKycSubmission?.reviewerNote;
  const showNote = (status.kycStatus === "REJECTED" || status.kycStatus === "ADDITIONAL_INFO_REQUESTED") && note;

  return (
    <div className="flex flex-col gap-4">
      {showNote && (
        <Notice
          tone={status.kycStatus === "REJECTED" ? "error" : "warning"}
          icon={<Icon d={ICON.alert} color={status.kycStatus === "REJECTED" ? "#C8312F" : "#B45309"} />}
          testId="reviewer-note"
        >
          <b className="block">{status.kycStatus === "REJECTED" ? "Reason from the reviewer" : "Note from the reviewer"}</b>
          <span>{note}</span>
        </Notice>
      )}

      <ol className="m-0 list-none p-0">
        <Row
          n={1}
          title="Email verification"
          detail={status.emailVerified ? "Your email address is confirmed." : "Confirm your email with the code we send."}
          pill={status.emailVerified ? "Verified" : "Pending"}
          tone={status.emailVerified ? "success" : "pending"}
        >
          {!status.emailVerified && (
            <Link href="/onboarding/verify-email" className={actionLink}>
              Verify now
            </Link>
          )}
        </Row>
        <Row
          n={2}
          title="Mobile verification"
          detail={status.mobileVerified ? "Your mobile number is confirmed." : "Confirm your mobile with a 6-digit OTP."}
          pill={status.mobileVerified ? "Verified" : "Pending"}
          tone={status.mobileVerified ? "success" : "pending"}
        >
          {!status.mobileVerified && (
            <Link href="/onboarding/verify-mobile" className={actionLink}>
              Verify now
            </Link>
          )}
        </Row>
        <Row n={3} title="KYC" detail={kyc.detail} pill={kyc.label} tone={kyc.tone}>
          {kycNext && (
            <Link href={`/onboarding/kyc/${kycNext.step}`} className={actionLink}>
              {kycNext.label}
            </Link>
          )}
        </Row>
        <Row
          n={4}
          title="Activation"
          detail={
            status.activated
              ? "Your savings account is open."
              : "Your account opens once email, mobile and KYC are complete and approved."
          }
          pill={status.activated ? "Active" : "Not activated"}
          tone={status.activated ? "success" : "pending"}
        >
          {status.activated && (
            <Link href="/dashboard" className={cn(primaryButtonClass, "min-h-[2.5rem] px-4 text-[0.875rem]")}>
              Go to your accounts
            </Link>
          )}
        </Row>
      </ol>
    </div>
  );
}
