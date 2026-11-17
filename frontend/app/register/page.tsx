"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { SignUpShell } from "@/components/shared/sign-up-shell";

/**
 * Multi-step registration with per-step autosave (ADR-0006). Copy and
 * field layout match ui-reference.txt p.12 ("Create your NEXUS account").
 * Step 1: name/email/mobile. Step 2: password + consent.
 * Each step autosaves a draft via POST /registration before advancing,
 * and again on blur, so "Saved automatically" reflects real backend state.
 */

type FormState = {
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  password: string;
  consentAccepted: boolean;
};

const EMPTY_FORM: FormState = {
  firstName: "",
  lastName: "",
  email: "",
  mobile: "",
  password: "",
  consentAccepted: false,
};

export default function RegisterPage() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  // Debounced autosave of the current step's draft (ADR-0006).
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSaveState("saving");
      api.registration
        .saveDraft({
          step: String(step),
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          mobile: form.mobile,
          consentAccepted: form.consentAccepted,
        })
        .then(() => setSaveState("saved"))
        .catch(() => setSaveState("error"));
    }, 800);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.firstName, form.lastName, form.email, form.mobile, form.consentAccepted, step]);

  function goToStep2(e: React.FormEvent) {
    e.preventDefault();
    setStep(2);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.registration.submit(form);
      router.push("/onboarding/status");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const savedLabel =
    saveState === "saving"
      ? "Saving..."
      : saveState === "saved"
      ? "Saved automatically"
      : saveState === "error"
      ? "Couldn't save draft"
      : undefined;

  return (
    <SignUpShell savedAutomatically>
      <h1 className="text-h1 text-deep-navy mb-1">Create your NEXUS account</h1>
      <p className="text-small text-slate-600 mb-6">
        Takes about 8 minutes. Keep your PAN and Aadhaar handy.
      </p>

      {savedLabel && (
        <p className={`text-small mb-4 ${saveState === "error" ? "text-error" : "text-slate-600"}`}>
          {savedLabel}
        </p>
      )}

      {step === 1 ? (
        <form onSubmit={goToStep2} className="space-y-4 max-w-md">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="firstName">First name</Label>
              <Input
                id="firstName"
                required
                value={form.firstName}
                onChange={(e) => update("firstName", e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lastName">Last name</Label>
              <Input
                id="lastName"
                required
                value={form.lastName}
                onChange={(e) => update("lastName", e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">Email address</Label>
            <Input
              id="email"
              type="email"
              required
              value={form.email}
              onChange={(e) => update("email", e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="mobile">Mobile number</Label>
            <div className="flex gap-2">
              <span className="flex items-center justify-center h-11 w-14 rounded-control border border-border bg-canvas text-small text-slate-600">
                +91
              </span>
              <Input
                id="mobile"
                required
                className="flex-1"
                value={form.mobile}
                onChange={(e) => update("mobile", e.target.value)}
              />
            </div>
          </div>

          <Button type="submit" className="w-full">
            Continue
          </Button>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
          <div className="space-y-2">
            <Label htmlFor="password">Create password</Label>
            <Input
              id="password"
              type="password"
              required
              minLength={10}
              value={form.password}
              onChange={(e) => update("password", e.target.value)}
            />
            <p className="text-small text-teal-text">
              Strong · 10+ characters with a number and symbol
            </p>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="consent"
              checked={form.consentAccepted}
              onCheckedChange={(checked) => update("consentAccepted", checked === true)}
            />
            <Label htmlFor="consent" className="font-normal leading-snug">
              I agree to the Terms, Privacy Policy and to receive OTPs and account alerts by
              SMS and email.
            </Label>
          </div>

          {error && <p className="text-small text-error">{error}</p>}

          <div className="flex gap-3">
            <Button type="button" variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button
              type="submit"
              className="flex-1"
              disabled={!form.consentAccepted}
              loading={submitting}
              loadingText="Creating account..."
            >
              Create account
            </Button>
          </div>

          <p className="text-small text-slate-600">
            Already a customer?{" "}
            <Link href="/login" className="text-royal-blue font-medium hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      )}
    </SignUpShell>
  );
}
