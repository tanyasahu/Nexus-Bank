import { OnboardingStatusView } from "@/components/shared/onboarding-status-view";

export default function OnboardingStatusPage() {
  return (
    <main className="min-h-screen bg-canvas p-6 md:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-h1 text-deep-navy">Your application status</h1>
          <p className="text-small text-slate-600 mt-1">
            Email verification, mobile verification, KYC and account activation are each
            tracked independently.
          </p>
        </div>
        <OnboardingStatusView />
      </div>
    </main>
  );
}
