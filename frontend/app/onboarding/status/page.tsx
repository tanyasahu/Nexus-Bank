import { OnboardingStatusView } from "@/components/shared/onboarding-status-view";
import { OnboardingShell } from "@/components/onboarding/onboarding-shell";
import { Heading, Lead } from "@/components/onboarding/ui";

export default function OnboardingStatusPage() {
  return (
    <OnboardingShell saveLabel="Saved automatically">
      <Heading>Your application status</Heading>
      <Lead>
        Email verification, mobile verification, KYC and account activation are each tracked independently.
      </Lead>
      <OnboardingStatusView />
    </OnboardingShell>
  );
}
