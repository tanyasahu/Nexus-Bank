"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, getAuthConfig, getSignupContact } from "@/lib/api";
import { SignUpShell } from "@/components/shared/sign-up-shell";
import { Heading, ICON, Icon, Lead, Notice, linkClass, primaryButtonClass } from "@/components/onboarding/ui";
import { OtpBoxes } from "@/components/onboarding/otp-boxes";

const RESEND_COOLDOWN_SECONDS = 30; // matches verification.service.ts sandbox default

/**
 * "Verify your mobile" (Onboarding.dc.html). Phase 1 has no real SMS
 * provider (SOW §7): the backend returns the OTP, which is shown in a
 * sandbox panel so a tester can type it into the six boxes.
 *
 * Twilio mode (Real identity TD §5, §9): the send response has no devOtp; a
 * real SMS is sent. We show the masked number and never show or prefill a
 * code. Provider errors arrive as plain API messages and are shown as-is.
 */
type Mode = "pending" | "sandbox" | "sms";

function maskedMobile(mobile: string | undefined): string | null {
  const digits = (mobile ?? "").replace(/D/g, "");
  return digits.length >= 4 ? `+91 ••••••${digits.slice(-4)}` : null;
}

export default function VerifyMobilePage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("pending");
  const [mobile, setMobile] = useState<string | null>(null);
  const [smsSent, setSmsSent] = useState(false);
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
        setMode(res.devOtp ? "sandbox" : "sms");
        setSmsSent(!res.devOtp);
        setCooldown(RESEND_COOLDOWN_SECONDS);
      })
      .catch(async (err) => {
        setError(err instanceof ApiError ? err.message : "Could not send an OTP.");
        const config = await getAuthConfig();
        setMode((m) => (m !== "pending" ? m : config.smsOtpProvider === "twilio" ? "sms" : "sandbox"));
      })
      .finally(() => setSending(false));
  }

  useEffect(() => {
    setMobile(maskedMobile(getSignupContact().mobile));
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

      {mode === "sms" ? (
        (sending || smsSent) && (
          <Notice tone="neutral" icon={<Icon d={ICON.phone} color="#B45309" />} testId="otp-sent-to">
            {sending ? "Sending…" : mobile ? `We've sent a code to ${mobile}` : "We've sent a code to your registered mobile number."}
          </Notice>
        )
      ) : mode === "pending" ? (
        <span className="text-[0.875rem] text-slate-600">Sending…</span>
      ) : (
        <Notice tone="neutral" icon={<Icon d={ICON.phone} color="#B45309" />}>
          <strong>Sandbox:</strong> no real SMS is sent. Your OTP is shown here instead.
          {sending && <span className="mt-1 block text-slate-600">Sending…</span>}
          {devOtp && (
            <span className="mt-2 block font-mono text-[1.375rem] tracking-[0.3em] text-ink-900" data-testid="dev-mobile-otp">
              {devOtp}
            </span>
          )}
        </Notice>
      )}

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
