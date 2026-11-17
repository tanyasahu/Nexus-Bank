"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Phase 1 has no real email provider (SOW §7) — the backend returns the
 * verification token directly instead of emailing it (see
 * lib/api.ts SendVerificationResponse). This screen shows that token
 * plainly, labeled as a sandbox simulation, so a human tester can copy
 * it into the field below exactly as they would from a real email link.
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
    <main className="min-h-screen bg-canvas flex items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardContent className="p-8 space-y-6">
          <div>
            <h1 className="text-h1 text-deep-navy">Verify your email</h1>
            <p className="text-small text-slate-600 mt-1">
              Enter the code we sent to confirm your email address.
            </p>
          </div>

          <div className="rounded-control bg-[#FEF4E2] border border-warning/30 p-3 text-small text-ink-900">
            <strong>Phase 1 sandbox:</strong> no real email is sent. Your verification code is shown
            below instead of being delivered.
            {sending && <p className="text-slate-600 mt-1">Sending...</p>}
            {devToken && (
              <p className="mt-2 font-mono text-ink-900 break-all" data-testid="dev-email-token">
                {devToken}
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="token">Verification code</Label>
              <Input id="token" required value={token} onChange={(e) => setToken(e.target.value)} />
            </div>
            {error && <p className="text-small text-error">{error}</p>}
            <Button type="submit" className="w-full" loading={submitting} loadingText="Verifying...">
              Verify email
            </Button>
            <Button type="button" variant="ghost" onClick={sendCode} disabled={sending}>
              Resend code
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
