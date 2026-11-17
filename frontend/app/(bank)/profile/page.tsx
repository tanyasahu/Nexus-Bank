import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OnboardingStatusView } from "@/components/shared/onboarding-status-view";

/**
 * /profile#kyc-status per technical-design.md §7 — reuses the same
 * OnboardingStatusView used at /onboarding/status. Security & MFA is
 * rendered disabled per ADR-0004 (no working MFA flow this pass).
 */
export default function ProfilePage() {
  return (
    <main className="min-h-screen bg-canvas p-6 md:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <h1 className="text-h1 text-deep-navy">Profile</h1>
        <Tabs defaultValue="kyc-status">
          <TabsList>
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="kyc-status" id="kyc-status">
              KYC status
            </TabsTrigger>
            <TabsTrigger value="security">Security &amp; MFA</TabsTrigger>
          </TabsList>
          <TabsContent value="details">
            <p className="text-small text-slate-600">
              Profile detail editing is out of scope for this pass.
            </p>
          </TabsContent>
          <TabsContent value="kyc-status">
            <OnboardingStatusView />
          </TabsContent>
          <TabsContent value="security">
            <div className="rounded-card border border-border bg-white p-6 opacity-60">
              <h2 className="text-h3 text-ink-900">Security &amp; MFA</h2>
              <p className="text-small text-slate-600 mt-2">
                Coming soon. Multi-factor authentication is deferred in Phase 1 (ADR-0004).
              </p>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
