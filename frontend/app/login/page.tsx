"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";

// Copy matches ui-reference.txt p.3 exactly (Sign in screen).
export default function LoginPage() {
  const router = useRouter();
  const [customerIdOrMobile, setCustomerIdOrMobile] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberId, setRememberId] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const session = await api.auth.login({ customerIdOrMobile, password });
      if (rememberId && typeof window !== "undefined") {
        window.localStorage.setItem("nexus_remembered_customer_id", customerIdOrMobile);
      }
      // Activated customers go to banking; others to their onboarding status (ADR-0003).
      router.push(session.activated ? "/dashboard" : "/onboarding/status");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-card border border-border shadow-e1 p-8 space-y-6">
        <div>
          <h1 className="text-h1 text-deep-navy">Sign in</h1>
          <p className="text-small text-slate-600 mt-1">
            New to NEXUS?{" "}
            <Link href="/register" className="text-royal-blue font-medium hover:underline">
              Open an account
            </Link>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="customerIdOrMobile">Customer ID or mobile number</Label>
            <Input
              id="customerIdOrMobile"
              required
              value={customerIdOrMobile}
              onChange={(e) => setCustomerIdOrMobile(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-16"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-3 top-0 h-11 text-small text-royal-blue"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            <div className="text-right">
              <Link href="/forgot-password" className="text-small text-royal-blue hover:underline">
                Forgot password?
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="rememberId"
              checked={rememberId}
              onCheckedChange={(checked) => setRememberId(checked === true)}
            />
            <Label htmlFor="rememberId" className="font-normal">
              Remember my Customer ID
            </Label>
          </div>

          {error && <p className="text-small text-error">{error}</p>}

          <Button type="submit" className="w-full" loading={submitting} loadingText="Signing in...">
            Continue
          </Button>
        </form>
      </div>
    </main>
  );
}
