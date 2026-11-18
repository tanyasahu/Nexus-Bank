"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { SignUpShell } from "@/components/shared/sign-up-shell";
import {
  Field,
  Heading,
  ICON,
  Icon,
  IconTile,
  Lead,
  Notice,
  TextInput,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/onboarding/ui";

/**
 * "Check your inbox" (Onboarding.dc.html). Phase 1 has no real email
 * provider (SOW §7): the backend returns the verification code instead of
 * emailing it, and this screen shows it in the design's waiting panel,
 * labelled as a sandbox simulation, so a tester can type it in.
 */
export default function VerifyEmailPage() {
  const router = useRouter();
  const [devToken, setDevToken] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [sending, setSending] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function sendCode() {
    setSending(true);
    setError(null);
    api.verification
      .sendEmail()
      .then((res) => setDevToken(res.devToken ?? null))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not send a verification code."))
      .finally(() => setSending(false));
  }

  useEffect(() => {
    sendCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.verification.confirmEmail({ token });
      router.push("/onboarding/status");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify this code. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SignUpShell saveLabel="Saved automatically">
      <IconTile tone="blue" d={ICON.mail} size="lg" />
      <Heading>Check your inbox</Heading>
      <Lead className="leading-[1.375rem]">
        We sent a verification code to your email address. Enter it below to confirm it&apos;s yours.
      </Lead>

      <Notice tone="neutral" icon={<Icon d={ICON.clock} color="#B45309" />}>
        <strong>Sandbox:</strong> no real email is sent. Your verification code is shown here instead.
        {sending && <span className="mt-1 block text-slate-600">Sending…</span>}
        {devToken && (
          <span className="mt-2 block break-all font-mono text-[0.9375rem] text-ink-900" data-testid="dev-email-token">
            {devToken}
          </span>
        )}
      </Notice>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <Field id="token" label="Verification code" error={error}>
          <TextInput
            id="token"
            required
            autoComplete="one-time-code"
            invalid={!!error}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className={`${secondaryButtonClass} flex-1`} onClick={sendCode} disabled={sending}>
            Resend email
          </button>
        </div>
        <button type="submit" className={primaryButtonClass} disabled={submitting}>
          {submitting ? "Verifying…" : "Verify email"}
        </button>
      </form>
    </SignUpShell>
  );
}
