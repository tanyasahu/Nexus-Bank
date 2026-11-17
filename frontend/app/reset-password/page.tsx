"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { SignUpShell } from "@/components/shared/sign-up-shell";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.auth.resetPassword({ token, newPassword });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SignUpShell>
      <h1 className="text-h1 text-deep-navy mb-2">Reset password</h1>
      {!token && (
        <p className="text-small text-warning mb-4">
          This link is missing a reset token. Request a new one from Forgot password.
        </p>
      )}
      {done ? (
        <div className="rounded-card border border-border bg-white p-6">
          <p className="text-body text-ink-900">Your password has been updated.</p>
          <Button className="mt-4" onClick={() => router.push("/login")}>
            Sign in
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 max-w-sm">
          <div className="space-y-2">
            <Label htmlFor="newPassword">New password</Label>
            <Input
              id="newPassword"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <p className="text-small text-teal-text">
              Strong · 10+ characters with a number and symbol
            </p>
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <Button type="submit" className="w-full" disabled={!token} loading={submitting} loadingText="Updating...">
            Update password
          </Button>
        </form>
      )}
    </SignUpShell>
  );
}
