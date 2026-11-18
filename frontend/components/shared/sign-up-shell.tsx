"use client";

import { OnboardingShell } from "@/components/onboarding/onboarding-shell";

/**
 * "Sign up & access" frame (Onboarding.dc.html). Kept as a thin wrapper so
 * /forgot-password and /reset-password share the onboarding layout.
 */
export function SignUpShell({
  children,
  savedAutomatically,
  saveLabel,
}: {
  children: React.ReactNode;
  savedAutomatically?: boolean;
  saveLabel?: string | null;
}) {
  return (
    <OnboardingShell saveLabel={saveLabel !== undefined ? saveLabel : savedAutomatically ? "Saved automatically" : null}>
      {children}
    </OnboardingShell>
  );
}
