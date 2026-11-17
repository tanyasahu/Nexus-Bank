"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const RESEND_COOLDOWN_SECONDS = 30; // matches verification.service.ts sandbox default

/**
 * Phase 1 has no real SMS provider (SOW §7) — the backend returns the
 * OTP directly instead of texting it (see lib/api.ts
 * SendVerificationResponse). Shown plainly, labeled as a sandbox
 * simulation, exactly as the UI reference's OTP screen style implies
 * ("Resend in 00:28") but with the code itself visible since nothing
 * delivers it externally here.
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
    <main className="min-h-screen bg-canvas flex items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardContent className="p-8 space-y-6">
          <div>
            <h1 className="text-h1 text-deep-navy">Verify your mobile number</h1>
            <p className="text-small text-slate-600 mt-1">Enter the one-time password we sent.</p>
          </div>

          <div className="rounded-control bg-[#FEF4E2] border border-warning/30 p-3 text-small text-ink-900">
            <strong>Phase 1 sandbox:</strong> no real SMS is sent. Your OTP is shown below instead of
            being delivered.
            {sending && <p className="text-slate-600 mt-1">Sending...</p>}
            {devOtp && (
              <p className="mt-2 font-mono text-h2 text-ink-900 tracking-widest" data-testid="dev-mobile-otp">
                {devOtp}
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="otp">One-time password</Label>
              <Input
                id="otp"
                required
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
              />
            </div>
            {error && <p className="text-small text-error">{error}</p>}
            <Button type="submit" className="w-full" loading={submitting} loadingText="Verifying...">
              Verify mobile number
            </Button>
            <Button type="button" variant="ghost" onClick={sendOtp} disabled={sending || cooldown > 0}>
              {cooldown > 0 ? `Resend in 00:${String(cooldown).padStart(2, "0")}` : "Resend OTP"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
