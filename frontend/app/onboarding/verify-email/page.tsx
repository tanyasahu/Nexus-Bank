"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, getAuthConfig, getSignupContact } from "@/lib/api";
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
 * "Check your inbox" (Onboarding.dc.html).
 *
 * Sandbox (SOW §7): the backend returns the verification code instead of
 * emailing it, and this screen shows it in the design's waiting panel,
 * labelled as a sandbox simulation, so a tester can type it in.
 *
 * Keycloak mode (Real identity TD §4.4, §9): the send response has no
 * devToken; a real link is emailed. The customer clicks it (Keycloak sends
 * them back with ?returned=1, which confirms automatically) or presses
 * "I've verified my email". Confirm sends `{}`; the backend checks Keycloak.
 */
type Mode = "pending" | "code" | "link";

export default function VerifyEmailPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("pending");
  const [email, setEmail] = useState<string | undefined>(undefined);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const [token, setToken] = useState("");
  const [sending, setSending] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function sendCode() {
    setSending(true);
    setError(null);
    api.verification
      .sendEmail()
      .then((res) => {
        setDevToken(res.devToken ?? null);
        setMode((m) => (m === "link" || !res.devToken ? "link" : "code"));
        if (!res.devToken) setLinkSent(true);
      })
      .catch(async (err) => {
        setError(err instanceof ApiError ? err.message : "Could not send a verification code.");
        const config = await getAuthConfig();
        setMode((m) => (m !== "pending" ? m : config.identityProvider === "keycloak" ? "link" : "code"));
      })
      .finally(() => setSending(false));
  }

  async function confirmLink() {
    setSubmitting(true);
    setError(null);
    try {
      await api.verification.confirmEmail({});
      router.push("/onboarding/status");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify your email. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    setEmail(getSignupContact().email);
    if (new URLSearchParams(window.location.search).get("returned") === "1") {
      // Back from the emailed link: don't send another email, just confirm.
      setMode("link");
      setLinkSent(true);
      setSending(false);
      void confirmLink();
      return;
    }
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

  if (mode === "link") {
    return (
      <SignUpShell saveLabel="Saved automatically">
        <IconTile tone="blue" d={ICON.mail} size="lg" />
        <Heading>Check your inbox</Heading>
        {sending ? (
          <Lead>Sending…</Lead>
        ) : linkSent ? (
          <Lead className="leading-[1.375rem]">
            <span data-testid="email-link-sent">
              We&apos;ve emailed a verification link to {email ?? "your email address"}. Open it, then come back here.
            </span>
          </Lead>
        ) : null}
        {error && (
          <span role="alert" className="text-[0.8125rem] text-error">
            {error}
          </span>
        )}
        <div className="flex flex-col gap-2.5">
          <button type="button" className={primaryButtonClass} onClick={confirmLink} disabled={submitting}>
            {submitting ? "Verifying…" : "I've verified my email"}
          </button>
          <button type="button" className={secondaryButtonClass} onClick={sendCode} disabled={sending}>
            Resend email
          </button>
        </div>
      </SignUpShell>
    );
  }

  return (
    <SignUpShell saveLabel="Saved automatically">
      <IconTile tone="blue" d={ICON.mail} size="lg" />
      <Heading>Check your inbox</Heading>
      <Lead className="leading-[1.375rem]">
        We sent a verification code to your email address. Enter it below to confirm it&apos;s yours.
      </Lead>

      {mode === "pending" ? (
        <span className="text-[0.875rem] text-slate-600">Sending…</span>
      ) : (
        <>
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
        </>
      )}
    </SignUpShell>
  );
}
