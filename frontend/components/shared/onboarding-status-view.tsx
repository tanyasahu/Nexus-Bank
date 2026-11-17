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
          {status.kycStatus === "REJECTED" && status.rejectionReason && (
            <p className="text-small text-slate-600">{status.rejectionReason}</p>
          )}
          {(status.kycStatus === "NOT_STARTED" ||
            status.kycStatus === "IN_PROGRESS" ||
            status.kycStatus === "REJECTED") && (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/onboarding/kyc/${status.registrationStep ?? "1"}`}>
                {status.kycStatus === "REJECTED" ? "Resubmit" : "Continue KYC"}
              </Link>
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-h3">Activation</CardTitle>
        </CardHeader>
        <CardContent>
          <StatusBadge
            label={status.activated ? "Active" : "Not activated"}
            tone={status.activated ? "success" : "pending"}
          />
        </CardContent>
      </Card>
    </div>
  );
}
