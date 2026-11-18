"use client";

import { OnboardingShell, KYC_STEPS } from "@/components/onboarding/onboarding-shell";

/** KYC frame: the onboarding shell with step marks and progress (Onboarding.dc.html). */
export function KycShell({ currentStep, children }: { currentStep: number; children: React.ReactNode }) {
  return <OnboardingShell kycStep={currentStep}>{children}</OnboardingShell>;
}

export { KYC_STEPS };
