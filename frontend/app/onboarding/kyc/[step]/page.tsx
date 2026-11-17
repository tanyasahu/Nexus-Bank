"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { KycShell, KYC_STEPS } from "@/components/shared/kyc-shell";

/**
 * 6-step KYC stepper (technical-design.md §7, UI ref p.12: Personal
 * information / Address verification / Identity documents / Nominee
 * details / Review & submit / Account created). Each step autosaves a
 * draft via POST /kyc/draft before moving on (ADR-0006); step 5 finalizes
 * with POST /kyc/submit; step 6 is a read-only confirmation.
 *
 * Document "upload" here is sample metadata only — Phase 1 never calls a
 * real document/identity verification service (SOW §7).
 */

export default function KycStepPage({ params }: { params: { step: string } }) {
  const router = useRouter();
  const stepNum = Number(params.step) || 1;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Minimal per-step sample fields — personal info, address, document
  // metadata, nominee — matching KycSubmission's Json fields in the data
  // model (technical-design.md §1).
  const [personalInfo, setPersonalInfo] = useState({ panName: "", aadhaarName: "", dob: "" });
  const [address, setAddress] = useState({ line1: "", city: "", pincode: "" });
  const [documents, setDocuments] = useState({ panNumber: "", aadhaarNumber: "" });
  const [nominee, setNominee] = useState({ name: "", relation: "" });
  const [draftLoaded, setDraftLoaded] = useState(false);

  // Each step is its own page mount, so answers saved on earlier steps (or
  // in an earlier session) must be reloaded from the server draft (ADR-0006).
  useEffect(() => {
    api.kyc
      .getDraft()
      .then(({ draft }) => {
        if (!draft) return;
        setPersonalInfo((p) => ({ ...p, ...draft.personalInfo }));
        setAddress((a) => ({ ...a, ...draft.address }));
        setDocuments((d) => ({ ...d, ...draft.documents }));
        if (draft.nominee) setNominee((n) => ({ ...n, ...draft.nominee }));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not load your saved answers."))
      .finally(() => setDraftLoaded(true));
  }, []);

  if (!draftLoaded && stepNum <= 5) {
    return (
      <KycShell currentStep={stepNum}>
        <p className="text-small text-slate-600">Loading your saved answers...</p>
      </KycShell>
    );
  }

  async function saveAndContinue(payload: Record<string, unknown>, nextStep: number) {
    setSaving(true);
    setError(null);
    try {
      await api.kyc.saveDraft({ step: String(stepNum), ...payload });
      router.push(`/onboarding/kyc/${nextStep}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save this step. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function submitKyc() {
    setSaving(true);
    setError(null);
    try {
      await api.kyc.submit();
      router.push("/onboarding/kyc/6");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not submit your KYC. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (stepNum === 1) {
    return (
      <KycShell currentStep={1}>
        <h1 className="text-h1 text-deep-navy mb-6">Personal information</h1>
        <div className="space-y-4 max-w-md">
          <div className="space-y-2">
            <Label htmlFor="panName">Name as per PAN</Label>
            <Input
              id="panName"
              value={personalInfo.panName}
              onChange={(e) => setPersonalInfo((p) => ({ ...p, panName: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="aadhaarName">Name as per Aadhaar</Label>
            <Input
              id="aadhaarName"
              value={personalInfo.aadhaarName}
              onChange={(e) => setPersonalInfo((p) => ({ ...p, aadhaarName: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="dob">Date of birth</Label>
            <Input
              id="dob"
              type="date"
              value={personalInfo.dob}
              onChange={(e) => setPersonalInfo((p) => ({ ...p, dob: e.target.value }))}
            />
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <Button
            onClick={() => saveAndContinue({ personalInfo }, 2)}
            loading={saving}
            loadingText="Saving..."
          >
            Continue
          </Button>
        </div>
      </KycShell>
    );
  }

  if (stepNum === 2) {
    return (
      <KycShell currentStep={2}>
        <h1 className="text-h1 text-deep-navy mb-6">Address verification</h1>
        <div className="space-y-4 max-w-md">
          <div className="space-y-2">
            <Label htmlFor="line1">Address line 1</Label>
            <Input
              id="line1"
              value={address.line1}
              onChange={(e) => setAddress((a) => ({ ...a, line1: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="city">City</Label>
              <Input
                id="city"
                value={address.city}
                onChange={(e) => setAddress((a) => ({ ...a, city: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pincode">PIN code</Label>
              <Input
                id="pincode"
                value={address.pincode}
                onChange={(e) => setAddress((a) => ({ ...a, pincode: e.target.value }))}
              />
            </div>
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => router.push("/onboarding/kyc/1")}>
              Back
            </Button>
            <Button onClick={() => saveAndContinue({ address }, 3)} loading={saving} loadingText="Saving...">
              Continue
            </Button>
          </div>
        </div>
      </KycShell>
    );
  }

  if (stepNum === 3) {
    return (
      <KycShell currentStep={3}>
        <h1 className="text-h1 text-deep-navy mb-2">Identity documents</h1>
        <p className="text-small text-slate-600 mb-6">
          Sample document references only — Phase 1 never performs real document verification.
        </p>
        <div className="space-y-4 max-w-md">
          <div className="space-y-2">
            <Label htmlFor="panNumber">PAN number</Label>
            <Input
              id="panNumber"
              value={documents.panNumber}
              onChange={(e) => setDocuments((d) => ({ ...d, panNumber: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="aadhaarNumber">Aadhaar number</Label>
            <Input
              id="aadhaarNumber"
              value={documents.aadhaarNumber}
              onChange={(e) => setDocuments((d) => ({ ...d, aadhaarNumber: e.target.value }))}
            />
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => router.push("/onboarding/kyc/2")}>
              Back
            </Button>
            <Button onClick={() => saveAndContinue({ documents }, 4)} loading={saving} loadingText="Saving...">
              Continue
            </Button>
          </div>
        </div>
      </KycShell>
    );
  }

  if (stepNum === 4) {
    return (
      <KycShell currentStep={4}>
        <h1 className="text-h1 text-deep-navy mb-2">Nominee details</h1>
        <p className="text-small text-slate-600 mb-6">Optional in Phase 1.</p>
        <div className="space-y-4 max-w-md">
          <div className="space-y-2">
            <Label htmlFor="nomineeName">Nominee name</Label>
            <Input
              id="nomineeName"
              value={nominee.name}
              onChange={(e) => setNominee((n) => ({ ...n, name: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="relation">Relationship</Label>
            <Input
              id="relation"
              value={nominee.relation}
              onChange={(e) => setNominee((n) => ({ ...n, relation: e.target.value }))}
            />
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => router.push("/onboarding/kyc/3")}>
              Back
            </Button>
            <Button onClick={() => saveAndContinue({ nominee }, 5)} loading={saving} loadingText="Saving...">
              Continue
            </Button>
          </div>
        </div>
      </KycShell>
    );
  }

  if (stepNum === 5) {
    return (
      <KycShell currentStep={5}>
        <h1 className="text-h1 text-deep-navy mb-6">Review &amp; submit</h1>
        <div className="space-y-3 max-w-md text-small text-ink-900">
          <ReviewRow label="Name (PAN)" value={personalInfo.panName} />
          <ReviewRow label="Name (Aadhaar)" value={personalInfo.aadhaarName} />
          <ReviewRow label="Address" value={`${address.line1}, ${address.city} ${address.pincode}`} />
          <ReviewRow label="PAN number" value={documents.panNumber} />
          <ReviewRow label="Aadhaar number" value={documents.aadhaarNumber} />
          <ReviewRow label="Nominee" value={nominee.name || "Not provided"} />
        </div>
        {error && <p className="text-small text-error mt-4">{error}</p>}
        <div className="flex gap-3 mt-6">
          <Button variant="secondary" onClick={() => router.push("/onboarding/kyc/4")}>
            Back
          </Button>
          <Button onClick={submitKyc} loading={saving} loadingText="Submitting...">
            Submit for review
          </Button>
        </div>
      </KycShell>
    );
  }

  // Step 6: confirmation. Does not claim activation — approval is a
  // separate admin-driven status (ADR-0002/0003); this is just "your
  // submission was received."
  return (
    <KycShell currentStep={6}>
      <div className="text-center space-y-4 py-10">
        <h1 className="text-h1 text-deep-navy">Submission received</h1>
        <p className="text-body text-slate-600">
          We&apos;ve received your KYC information. An admin will review it — you&apos;ll see the
          outcome on your status page.
        </p>
        <Button asChild>
          <Link href="/onboarding/status">View my status</Link>
        </Button>
      </div>
    </KycShell>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b border-border py-2">
      <span className="text-slate-600">{label}</span>
      <span className="font-medium">{value || "—"}</span>
    </div>
  );
}
