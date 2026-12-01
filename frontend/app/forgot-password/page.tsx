"use client";

import { useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { SignUpShell } from "@/components/shared/sign-up-shell";

/**
 * Sandbox: the backend returns a devToken (never shown here). Keycloak mode
 * (Real identity TD §4.5, §9): no devToken; a real reset link is emailed, so
 * we add "Check your inbox" and never route to /reset-password.
 */
export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [emailedLink, setEmailedLink] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const isEmail = identifier.includes("@");
      const res = await api.auth.forgotPassword(isEmail ? { email: identifier } : { mobile: identifier });
      setEmailedLink(!res?.devToken);
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SignUpShell>
      <h1 className="text-h1 text-deep-navy mb-2">Forgot password</h1>
      <p className="text-small text-slate-600 mb-6">
        Enter the email or mobile number on your account and we&apos;ll send you a reset link.
      </p>

      {sent ? (
        <div className="rounded-card border border-border bg-white p-6">
          <p className="text-body text-ink-900">
            If an account matches {identifier}, we&apos;ve sent reset instructions.
          </p>
          {emailedLink && <p className="text-body text-ink-900 mt-2">Check your inbox for a reset link.</p>}
          <Link href="/login" className="text-small text-royal-blue hover:underline mt-4 inline-block">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 max-w-sm">
          <div className="space-y-2">
            <Label htmlFor="identifier">Email or mobile number</Label>
            <Input
              id="identifier"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <Button type="submit" className="w-full" loading={submitting} loadingText="Sending...">
            Send reset link
          </Button>
        </form>
      )}
    </SignUpShell>
  );
}
