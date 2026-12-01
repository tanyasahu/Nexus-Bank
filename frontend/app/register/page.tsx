"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError, rememberSignupContact } from "@/lib/api";
import { SignUpShell } from "@/components/shared/sign-up-shell";
import { cn } from "@/lib/utils";
import {
  CheckRow,
  Field,
  Heading,
  Lead,
  Notice,
  TextInput,
  inputClass,
  linkClass,
  primaryButtonClass,
} from "@/components/onboarding/ui";

/**
 * Registration, one form as drawn in Onboarding.dc.html ("Create your NEXUS
 * account"). The draft autosaves (debounced) via POST /registration so the
 * header's "Saved automatically" reflects real backend state (ADR-0006).
 * The password itself is never part of a draft.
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

/** 0..4: length ≥10, a number, a symbol, upper and lower case. */
function passwordScore(pw: string) {
  return [
    pw.length >= 10,
    /\d/.test(pw),
    /[^A-Za-z0-9]/.test(pw),
    /[a-z]/.test(pw) && /[A-Z]/.test(pw),
  ].filter(Boolean).length;
}

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touched = useRef(false);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    touched.current = true;
    setForm((f) => ({ ...f, [key]: value }));
  }

  // Debounced draft autosave (ADR-0006). Nothing is saved until the customer types.
  useEffect(() => {
    if (!touched.current) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSaveState("saving");
      api.registration
        .saveDraft({
          step: "1",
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
  }, [
    form.firstName,
    form.lastName,
    form.email,
    form.mobile,
    form.consentAccepted,
  ]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.registration.submit(form);
      rememberSignupContact(form.email, form.mobile);
      router.push("/onboarding/status");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Something went wrong. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const saveLabel =
    saveState === "saving"
      ? "Saving…"
      : saveState === "error"
        ? "Couldn't save draft"
        : "Saved automatically";

  const score = passwordScore(form.password);
  const strength =
    form.password.length === 0
      ? null
      : score === 4
        ? { word: "Strong", bar: "bg-success", text: "text-[#0E6B4C]" }
        : score >= 2
          ? { word: "Fair", bar: "bg-warning", text: "text-warning" }
          : { word: "Weak", bar: "bg-error", text: "text-error" };

  return (
    <SignUpShell saveLabel={saveLabel}>
      <Heading>Create your NEXUS account</Heading>
      <Lead>Takes about 8 minutes. Keep your PAN and Aadhaar handy.</Lead>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-4">
          <Field id="firstName" label="First name">
            <TextInput
              id="firstName"
              required
              autoComplete="given-name"
              value={form.firstName}
              onChange={(e) => update("firstName", e.target.value)}
            />
          </Field>
          <Field id="lastName" label="Last name">
            <TextInput
              id="lastName"
              required
              autoComplete="family-name"
              value={form.lastName}
              onChange={(e) => update("lastName", e.target.value)}
            />
          </Field>
        </div>

        <Field id="email" label="Email address">
          <TextInput
            id="email"
            type="email"
            required
            autoComplete="email"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
          />
        </Field>

        <Field id="mobile" label="Mobile number">
          <div className="flex gap-2">
            <span
              aria-hidden="true"
              className={cn(
                inputClass,
                "flex w-auto flex-none items-center bg-canvas",
              )}
            >
              +91
            </span>
            <TextInput
              id="mobile"
              required
              inputMode="numeric"
              autoComplete="tel-national"
              className="flex-1"
              value={form.mobile}
              onChange={(e) => update("mobile", e.target.value)}
            />
          </div>
        </Field>

        <Field id="password" label="Create password">
          <TextInput
            id="password"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            aria-describedby="password-strength"
            value={form.password}
            onChange={(e) => update("password", e.target.value)}
          />
          <div className="flex gap-1" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-[2px] ${strength && i < score ? strength.bar : "bg-[#E3E8F2]"}`}
              />
            ))}
          </div>
          <span
            id="password-strength"
            className={`text-[0.75rem] ${strength ? strength.text : "text-slate-600"}`}
          >
            {strength ? `${strength.word} · ` : ""}10+ characters with a number
            and symbol
          </span>
        </Field>

        <CheckRow
          id="consent"
          checked={form.consentAccepted}
          onChange={(v) => update("consentAccepted", v)}
        >
          I agree to the Terms, Privacy Policy and to receive OTPs and account
          alerts by SMS and email.
        </CheckRow>

        {error && (
          <Notice tone="error" role="alert">
            {error}
          </Notice>
        )}

        <button
          type="submit"
          className={primaryButtonClass}
          disabled={!form.consentAccepted || submitting}
        >
          {submitting ? "Creating account…" : "Create account"}
        </button>

        <span className="text-center text-[0.8125rem] text-slate-600">
          Already a customer?{" "}
          <Link href="/login" className={linkClass}>
            Sign in
          </Link>
        </span>
      </form>
    </SignUpShell>
  );
}
