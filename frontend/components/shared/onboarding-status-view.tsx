"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, type KycStatusResponse } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * Multi-status onboarding view: email / mobile / KYC / activation, each
 * tracked and shown independently (business-requirements.md Decision 3,
 * technical-design.md §7 /onboarding/status and /profile#kyc-status).
 *
 * Route access itself is never gated on activation client-side — only
 * on whether the GET /kyc/status call succeeds. A 401 here means "please
 * log in," not "you're not activated" (ADR-0003).
 */

type Badge = "success" | "pending" | "failed" | "processing";

function StatusBadge({ label, tone }: { label: string; tone: Badge }) {
  const toneClass: Record<Badge, string> = {
    success: "bg-[#E6F4EE] text-success",
    pending: "bg-[#FDF3E3] text-warning",
    failed: "bg-[#FBE9E8] text-error",
    processing: "bg-[#E8EDFD] text-royal-blue",
  };
  return (
    <span className={`inline-flex items-center rounded-pill px-3 py-1 text-small font-medium ${toneClass[tone]}`}>
      {label}
    </span>
  );
}

function kycTone(status: KycStatusResponse["kycStatus"]): { label: string; tone: Badge } {
  switch (status) {
    case "APPROVED":
      return { label: "Approved", tone: "success" };
    case "REJECTED":
      return { label: "Rejected", tone: "failed" };
    case "PENDING_REVIEW":
      return { label: "Pending review", tone: "pending" };
    case "ADDITIONAL_INFO_REQUESTED":
      return { label: "Additional info requested", tone: "pending" };
    case "IN_PROGRESS":
      return { label: "In progress", tone: "processing" };
    default:
      return { label: "Not started", tone: "pending" };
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
    return <p className="text-small text-slate-600">Loading your status...</p>;
  }

  if (authRequired) {
    return (
      <Card>
        <CardContent className="py-8 text-center space-y-3">
          <p className="text-body text-ink-900">Sign in to see your onboarding status.</p>
          <Button asChild>
            <Link href="/login">Sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (error || !status) {
    return <p className="text-small text-error">{error ?? "Something went wrong."}</p>;
  }

  const kyc = kycTone(status.kycStatus);
  const kycNext = kycAction(status);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-h3">Email verification</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StatusBadge
            label={status.emailVerified ? "Verified" : "Pending"}
            tone={status.emailVerified ? "success" : "pending"}
          />
          {!status.emailVerified && (
            <Button asChild size="sm" variant="secondary">
              <Link href="/onboarding/verify-email">Verify now</Link>
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-h3">Mobile verification</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StatusBadge
            label={status.mobileVerified ? "Verified" : "Pending"}
            tone={status.mobileVerified ? "success" : "pending"}
          />
          {!status.mobileVerified && (
            <Button asChild size="sm" variant="secondary">
              <Link href="/onboarding/verify-mobile">Verify now</Link>
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-h3">KYC</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StatusBadge label={kyc.label} tone={kyc.tone} />
          {(status.kycStatus === "REJECTED" || status.kycStatus === "ADDITIONAL_INFO_REQUESTED") &&
            status.latestKycSubmission?.reviewerNote && (
              <p className="text-small text-slate-600">{status.latestKycSubmission.reviewerNote}</p>
            )}
          {kycNext && (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/onboarding/kyc/${kycNext.step}`}>{kycNext.label}</Link>
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-h3">Activation</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StatusBadge
            label={status.activated ? "Active" : "Not activated"}
            tone={status.activated ? "success" : "pending"}
          />
          {status.activated && (
            <Button asChild size="sm">
              <Link href="/dashboard">Go to your accounts</Link>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
