"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { useBanking } from "@/components/shell/banking-context";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OnboardingStatusView } from "@/components/shared/onboarding-status-view";
import { TIER_LABEL } from "@/components/banking/activity-list";

/**
 * Profile & settings (design p.730–751). KYC status reuses OnboardingStatusView;
 * Security & MFA stays disabled per ADR-0004. Fields the API doesn't expose show "—".
 */
export default function ProfilePage() {
  const { overview } = useBanking();
  const c = overview.customer;
  const name = `${c.firstName} ${c.lastName}`.trim();
  const initials = `${c.firstName[0] ?? ""}${c.lastName[0] ?? ""}`.toUpperCase();

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-4">
        <span aria-hidden className="h-14 w-14 shrink-0 rounded-full bg-hero text-white text-h3 font-semibold flex items-center justify-center">{initials}</span>
        <div className="min-w-0">
          <h1 className="min-w-0 text-h1 text-deep-navy break-words">{name}</h1>
          <p className="text-small text-body-secondary">Customer ID {c.customerNumber ?? "—"} · customer since — · {TIER_LABEL[c.tier]}</p>
        </div>
      </div>

      <Tabs defaultValue="personal">
        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <TabsList className="w-max">
            <TabsTrigger value="personal">Personal profile</TabsTrigger>
            <TabsTrigger value="contact">Contact &amp; address</TabsTrigger>
            <TabsTrigger value="kyc-status" id="kyc-status">KYC status</TabsTrigger>
            <TabsTrigger value="security">Security &amp; MFA</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
            <TabsTrigger value="privacy">Privacy</TabsTrigger>
            <TabsTrigger value="accessibility" id="accessibility">Accessibility</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="personal">
          <Panel title="Personal profile" note="Name, DOB and PAN change only via branch with documents">
            <Grid rows={[["Full name", name], ["Date of birth", "—"], ["PAN", "—"], ["Aadhaar", "—"], ["Occupation", "—"], ["Annual income", "—"], ["Marital status", "—"], ["Tax residency", "—"]]} />
          </Panel>
        </TabsContent>
        <TabsContent value="contact">
          <Panel title="Contact & address">
            <Grid rows={[["Email", "—"], ["Mobile", "—"], ["UPI ID", c.upiId ?? "—"], ["Address", "—"]]} />
          </Panel>
        </TabsContent>
        <TabsContent value="kyc-status">
          <OnboardingStatusView />
        </TabsContent>
        <TabsContent value="security">
          <div className="rounded-card border border-border bg-white p-6 opacity-60">
            <h2 className="text-h3 text-ink-900">Security &amp; MFA</h2>
            <p className="text-small text-slate-600 mt-2">This service isn’t available in the demo yet.</p>
          </div>
        </TabsContent>
        <TabsContent value="notifications">
          <Panel title="Notifications">
            <p className="text-small text-body-secondary">Payment and account alerts appear under Alerts. Choosing SMS or email channels isn’t available in this sandbox.</p>
          </Panel>
        </TabsContent>
        <TabsContent value="privacy">
          <Panel title="Privacy">
            <p className="text-small text-body-secondary">Privacy and consent settings aren’t available in this sandbox. Sample data only.</p>
          </Panel>
        </TabsContent>
        <TabsContent value="accessibility">
          <ComfortSetting />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-card border border-border bg-white p-5 shadow-e1">
      <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 mb-4">
        <h2 className="text-h3 text-ink-900">{title}</h2>
        {note && <p className="text-small text-body-secondary">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Grid({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-small text-body-secondary">{k}</dt>
          <dd className="text-body text-ink-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function ComfortSetting() {
  const { comfort, setComfort } = useBanking();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await setComfort(!comfort);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save this setting. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Accessibility">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p id="comfort-label" className="text-body font-semibold text-ink-900">Comfort view</p>
          <ul className="mt-2 list-disc pl-5 text-small text-ink-700 space-y-1">
            <li>Text 20% bigger, larger buttons and more space</li>
            <li>A simpler home with just four actions: Balance, Send money, Pay bills, Call my RM</li>
            <li>Plain language — “Money sent”, not bank jargon</li>
            <li>More time for one-time passwords and a “Call us” button on every money screen</li>
          </ul>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={comfort}
          aria-labelledby="comfort-label"
          disabled={busy}
          onClick={toggle}
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-pill transition-colors disabled:opacity-50 ${comfort ? "bg-royal-blue" : "bg-border"}`}
        >
          <span className={`inline-block h-6 w-6 rounded-full bg-white shadow-e1 transition-transform ${comfort ? "translate-x-7" : "translate-x-1"}`} />
        </button>
      </div>
      <p className="text-small text-body-secondary mt-3" role="status">{busy ? "Saving…" : comfort ? "Comfort view is on." : "Standard view is on."}</p>
      {error && <p role="alert" className="text-small text-error mt-1">{error}</p>}
    </Panel>
  );
}
