"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { SignUpShell } from "@/components/shared/sign-up-shell";
import { Heading, ICON, Icon, Lead, Notice, linkClass, primaryButtonClass } from "@/components/onboarding/ui";
import { OtpBoxes } from "@/components/onboarding/otp-boxes";

const RESEND_COOLDOWN_SECONDS = 30; // matches verification.service.ts sandbox default

/**
 * "Verify your mobile" (Onboarding.dc.html). Phase 1 has no real SMS
 * provider (SOW §7): the backend returns the OTP, which is shown in a
 * sandbox panel so a tester can type it into the six boxes.
 */
export default function VerifyMobilePage() {
  const router = useRouter();
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [sending, setSending] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  function sendOtp() {
    setSending(true);
    setError(null);
    api.verification
      .sendMobileOtp()
      .then((res) => {
        setDevOtp(res.devOtp ?? null);
        setCooldown(RESEND_COOLDOWN_SECONDS);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not send an OTP."))
      .finally(() => setSending(false));
  }

  useEffect(() => {
    sendOtp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (otp.length !== 6) {
      setError("Enter all 6 digits of the OTP.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.verification.confirmMobileOtp({ otp });
      router.push("/onboarding/status");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Incorrect OTP. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SignUpShell saveLabel="Saved automatically">
      <Heading>Verify your mobile</Heading>
      <Lead>Enter the 6-digit OTP sent to your registered mobile number.</Lead>

      <Notice tone="neutral" icon={<Icon d={ICON.phone} color="#B45309" />}>
        <strong>Sandbox:</strong> no real SMS is sent. Your OTP is shown here instead.
        {sending && <span className="mt-1 block text-slate-600">Sending…</span>}
        {devOtp && (
          <span className="mt-2 block font-mono text-[1.375rem] tracking-[0.3em] text-ink-900" data-testid="dev-mobile-otp">
            {devOtp}
          </span>
        )}
      </Notice>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <OtpBoxes value={otp} onChange={setOtp} invalid={!!error} />
        {error && (
          <span role="alert" className="text-[0.8125rem] text-error">
            {error}
          </span>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-slate-600">
          {cooldown > 0 ? (
            <span>
              Resend available in <b className="text-ink-900">00:{String(cooldown).padStart(2, "0")}</b>
            </span>
          ) : (
            <button type="button" onClick={sendOtp} disabled={sending} className={`${linkClass} bg-transparent p-0`}>
              Resend OTP
            </button>
          )}
        </div>
        <button type="submit" className={primaryButtonClass} disabled={submitting}>
          {submitting ? "Verifying…" : "Verify mobile"}
        </button>
      </form>
    </SignUpShell>
  );
}
