"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError, type KycStatusResponse } from "@/lib/api";
import { banking, type AccountSummary } from "@/lib/banking-api";
import { KycShell } from "@/components/shared/kyc-shell";
import {
  CheckRow,
  DetailGrid,
  Field,
  Heading,
  ICON,
  Icon,
  IconTile,
  Lead,
  Notice,
  SelectInput,
  StepOverline,
  SuccessHero,
  TextInput,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/onboarding/ui";

/**
 * 6-step KYC stepper (technical-design.md §7; Onboarding.dc.html). Each
 * step autosaves the draft via POST /kyc/draft before moving on (ADR-0006);
 * step 5 finalises with POST /kyc/submit; step 6 confirms.
 *
 * The draft's personalInfo/address/documents/nominee are free-form JSON,
 * so the design's extra fields (gender, occupation, nominee share, …) are
 * stored there. Documents are sandbox metadata only: a chosen file records
 * its name and size, nothing is uploaded or verified (SOW §7).
 */

type Personal = {
  panName: string;
  aadhaarName: string;
  dob: string;
  gender: string;
  maritalStatus: string;
  occupation: string;
  annualIncome: string;
  fatherOrSpouseName: string;
};
type Address = {
  line1: string;
  line2: string;
  pincode: string;
  city: string;
  state: string;
  sameAsPermanent: string;
};
type Documents = {
  panNumber: string;
  aadhaarNumber: string;
  panFile: string;
  aadhaarFile: string;
  selfieFile: string;
  signatureFile: string;
};
type Nominee = { name: string; relation: string; dob: string; share: string };

const EMPTY_PERSONAL: Personal = {
  panName: "",
  aadhaarName: "",
  dob: "",
  gender: "",
  maritalStatus: "",
  occupation: "",
  annualIncome: "",
  fatherOrSpouseName: "",
};
const EMPTY_ADDRESS: Address = {
  line1: "",
  line2: "",
  pincode: "",
  city: "",
  state: "",
  sameAsPermanent: "true",
};
const EMPTY_DOCS: Documents = {
  panNumber: "",
  aadhaarNumber: "",
  panFile: "",
  aadhaarFile: "",
  selfieFile: "",
  signatureFile: "",
};
const EMPTY_NOMINEE: Nominee = {
  name: "",
  relation: "",
  dob: "",
  share: "100",
};

const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function fmtDate(iso: string) {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

function nomineeList(
  raw: Record<string, unknown> | null | undefined,
): Nominee[] {
  if (!raw || !raw.name) return [{ ...EMPTY_NOMINEE }];
  const first: Nominee = {
    name: String(raw.name ?? ""),
    relation: String(raw.relation ?? ""),
    dob: String(raw.dob ?? ""),
    share: String(raw.share ?? "100"),
  };
  const others = Array.isArray(raw.others) ? (raw.others as Nominee[]) : [];
  return [first, ...others.map((o) => ({ ...EMPTY_NOMINEE, ...o }))];
}

export default function KycStepPage({ params }: { params: { step: string } }) {
  const router = useRouter();
  const stepNum = Math.min(Math.max(Number(params.step) || 1, 1), 6);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [personal, setPersonal] = useState<Personal>(EMPTY_PERSONAL);
  const [address, setAddress] = useState<Address>(EMPTY_ADDRESS);
  const [documents, setDocuments] = useState<Documents>(EMPTY_DOCS);
  const [nominees, setNominees] = useState<Nominee[]>([{ ...EMPTY_NOMINEE }]);
  const [declared, setDeclared] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);

  // Each step is its own page mount, so answers saved earlier (or in an
  // earlier session) are reloaded from the server draft (ADR-0006).
  useEffect(() => {
    api.kyc
      .getDraft()
      .then(({ draft }) => {
        if (!draft) return;
        setPersonal((p) => ({ ...p, ...draft.personalInfo }));
        setAddress((a) => ({ ...a, ...draft.address }));
        setDocuments((d) => ({ ...d, ...draft.documents }));
        setNominees(
          nomineeList(draft.nominee as Record<string, unknown> | null),
        );
      })
      .catch((err) =>
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not load your saved answers.",
        ),
      )
      .finally(() => setDraftLoaded(true));
  }, []);

  if (!draftLoaded && stepNum <= 5) {
    return (
      <KycShell currentStep={stepNum}>
        <p className="text-small text-slate-600" role="status">
          Loading your saved answers…
        </p>
      </KycShell>
    );
  }

  async function saveAndContinue(
    payload: Record<string, unknown>,
    nextStep: number,
  ) {
    setSaving(true);
    setError(null);
    try {
      await api.kyc.saveDraft({ step: String(stepNum), ...payload });
      router.push(`/onboarding/kyc/${nextStep}`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not save this step. Try again.",
      );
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
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not submit your KYC. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const errorBanner = error && (
    <Notice
      tone="error"
      role="alert"
      icon={<Icon d={ICON.alert} color="#C8312F" />}
    >
      {error}
    </Notice>
  );

  function navRow({
    back,
    nextLabel,
    onNext,
  }: {
    back?: number;
    nextLabel: string;
    onNext: () => void;
  }) {
    return (
      <div className="flex flex-wrap justify-between gap-3">
        {back ? (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => router.push(`/onboarding/kyc/${back}`)}
          >
            Back
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className={primaryButtonClass}
          onClick={onNext}
          disabled={saving}
        >
          {saving ? "Saving…" : nextLabel}
        </button>
      </div>
    );
  }

  /* ---------- Step 1: personal information ---------- */
  if (stepNum === 1) {
    const set =
      (k: keyof Personal) =>
      (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        setPersonal((p) => ({ ...p, [k]: e.target.value }));
        setFieldErrors((fe) => ({ ...fe, [k]: "" }));
      };
    const panValid = PAN_RE.test(documents.panNumber);

    function next() {
      const errs: Record<string, string> = {};
      if (!personal.panName.trim())
        errs.panName = "This field is required for KYC.";
      if (!personal.aadhaarName.trim())
        errs.aadhaarName = "This field is required for KYC.";
      if (!personal.dob) errs.dob = "This field is required for KYC.";
      if (documents.panNumber && !panValid)
        errs.panNumber = "Enter a PAN like ABCDE1234F.";
      if (!personal.fatherOrSpouseName.trim())
        errs.fatherOrSpouseName = "This field is required for KYC.";
      setFieldErrors(errs);
      if (Object.keys(errs).length) return;
      saveAndContinue({ personalInfo: personal, documents }, 2);
    }

    return (
      <KycShell currentStep={1}>
        <StepOverline step={1} />
        <Heading>Personal information</Heading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="panName"
            label="Name as per PAN"
            error={fieldErrors.panName}
          >
            <TextInput
              id="panName"
              value={personal.panName}
              onChange={set("panName")}
              invalid={!!fieldErrors.panName}
            />
          </Field>
          <Field
            id="aadhaarName"
            label="Name as per Aadhaar"
            error={fieldErrors.aadhaarName}
          >
            <TextInput
              id="aadhaarName"
              value={personal.aadhaarName}
              onChange={set("aadhaarName")}
              invalid={!!fieldErrors.aadhaarName}
            />
          </Field>
          <Field
            id="panNumber"
            label="PAN number"
            error={fieldErrors.panNumber}
          >
            <div
              className={`flex h-[2.875rem] items-center justify-between gap-2 rounded-[12px] border bg-white px-3 focus-within:border-royal-blue focus-within:shadow-focus ${
                fieldErrors.panNumber
                  ? "border-[1.5px] border-error"
                  : panValid
                    ? "border-success"
                    : "border-[#CBD3E1]"
              }`}
            >
              <input
                id="panNumber"
                value={documents.panNumber}
                onChange={(e) => {
                  setDocuments((d) => ({
                    ...d,
                    panNumber: e.target.value.toUpperCase(),
                  }));
                  setFieldErrors((fe) => ({ ...fe, panNumber: "" }));
                }}
                aria-invalid={!!fieldErrors.panNumber || undefined}
                maxLength={10}
                className="min-w-0 flex-1 border-0 bg-transparent text-[0.9375rem] uppercase text-ink-900 outline-none"
              />
              {panValid && (
                <span className="flex-none text-[0.75rem] font-semibold text-[#0E6B4C]">
                  ✓ Valid format
                </span>
              )}
            </div>
          </Field>
          <Field id="dob" label="Date of birth" error={fieldErrors.dob}>
            <TextInput
              id="dob"
              type="date"
              value={personal.dob}
              onChange={set("dob")}
              invalid={!!fieldErrors.dob}
            />
          </Field>
          <Field id="gender" label="Gender">
            <SelectInput
              id="gender"
              value={personal.gender}
              onChange={set("gender")}
            >
              <option value="">Select</option>
              <option>Male</option>
              <option>Female</option>
              <option>Other</option>
            </SelectInput>
          </Field>
          <Field id="maritalStatus" label="Marital status">
            <SelectInput
              id="maritalStatus"
              value={personal.maritalStatus}
              onChange={set("maritalStatus")}
            >
              <option value="">Select</option>
              <option>Single</option>
              <option>Married</option>
              <option>Divorced</option>
              <option>Widowed</option>
            </SelectInput>
          </Field>
          <Field id="occupation" label="Occupation">
            <SelectInput
              id="occupation"
              value={personal.occupation}
              onChange={set("occupation")}
            >
              <option value="">Select</option>
              <option>Salaried, private sector</option>
              <option>Salaried, government</option>
              <option>Self-employed</option>
              <option>Business owner</option>
              <option>Student</option>
              <option>Retired</option>
              <option>Homemaker</option>
            </SelectInput>
          </Field>
          <Field id="annualIncome" label="Annual income">
            <SelectInput
              id="annualIncome"
              value={personal.annualIncome}
              onChange={set("annualIncome")}
            >
              <option value="">Select</option>
              <option>Below ₹5 L</option>
              <option>₹5 L – ₹15 L</option>
              <option>₹15 L – ₹25 L</option>
              <option>Above ₹25 L</option>
            </SelectInput>
          </Field>
        </div>
        <Field
          id="fatherOrSpouseName"
          label="Father's or spouse's name"
          error={fieldErrors.fatherOrSpouseName}
        >
          <TextInput
            id="fatherOrSpouseName"
            placeholder="As per PAN records"
            value={personal.fatherOrSpouseName}
            onChange={set("fatherOrSpouseName")}
            invalid={!!fieldErrors.fatherOrSpouseName}
          />
        </Field>
        {errorBanner}
        {navRow({ nextLabel: "Save and continue", onNext: next })}
      </KycShell>
    );
  }

  /* ---------- Step 2: address ---------- */
  if (stepNum === 2) {
    const set =
      (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setAddress((a) => ({ ...a, [k]: e.target.value }));
    return (
      <KycShell currentStep={2}>
        <StepOverline step={2} />
        <Heading>Address verification</Heading>
        <Notice tone="info" icon={<Icon d={ICON.alert} color="#315CF5" />}>
          Enter your permanent address as it appears on your Aadhaar. In this
          sandbox nothing is fetched from DigiLocker.
        </Notice>
        <Field id="line1" label="Address line 1">
          <TextInput
            id="line1"
            autoComplete="address-line1"
            value={address.line1}
            onChange={set("line1")}
          />
        </Field>
        <Field id="line2" label="Address line 2">
          <TextInput
            id="line2"
            autoComplete="address-line2"
            value={address.line2}
            onChange={set("line2")}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="pincode" label="PIN code">
            <TextInput
              id="pincode"
              inputMode="numeric"
              maxLength={6}
              value={address.pincode}
              onChange={set("pincode")}
            />
          </Field>
          <Field id="city" label="City">
            <TextInput id="city" value={address.city} onChange={set("city")} />
          </Field>
          <Field id="state" label="State">
            <TextInput
              id="state"
              value={address.state}
              onChange={set("state")}
            />
          </Field>
        </div>
        <CheckRow
          id="sameAsPermanent"
          checked={address.sameAsPermanent !== "false"}
          onChange={(v) =>
            setAddress((a) => ({ ...a, sameAsPermanent: String(v) }))
          }
        >
          Communication address is the same as permanent address
        </CheckRow>
        {errorBanner}
        {navRow({
          back: 1,
          nextLabel: "Save and continue",
          onNext: () => saveAndContinue({ address }, 3),
        })}
      </KycShell>
    );
  }

  /* ---------- Step 3: documents ---------- */
  if (stepNum === 3) {
    return (
      <KycShell currentStep={3}>
        <StepOverline step={3} />
        <Heading>Upload identity documents</Heading>
        <Lead>
          JPG, PNG or PDF, up to 5 MB each. Make sure all four corners are
          visible. Sandbox: files are not uploaded or checked; only the file
          name is recorded.
        </Lead>
        <DocTile
          id="panFile"
          title="PAN card"
          detail={
            documents.panNumber
              ? `PAN ${documents.panNumber}`
              : "Add your PAN number on step 1"
          }
          value={documents.panFile}
          onChange={(v) => setDocuments((d) => ({ ...d, panFile: v }))}
        />
        <DocTile
          id="aadhaarFile"
          title="Aadhaar, back side"
          value={documents.aadhaarFile}
          onChange={(v) => setDocuments((d) => ({ ...d, aadhaarFile: v }))}
        >
          <Field id="aadhaarNumber" label="Aadhaar number">
            <TextInput
              id="aadhaarNumber"
              inputMode="numeric"
              maxLength={12}
              value={documents.aadhaarNumber}
              onChange={(e) =>
                setDocuments((d) => ({ ...d, aadhaarNumber: e.target.value }))
              }
            />
          </Field>
        </DocTile>
        <DocTile
          id="selfieFile"
          title="Selfie with live check"
          detail="A clear photo of your face in good light"
          accept="image/*"
          value={documents.selfieFile}
          onChange={(v) => setDocuments((d) => ({ ...d, selfieFile: v }))}
        />
        <DocTile
          id="signatureFile"
          title="Signature"
          detail="Signature on white paper"
          value={documents.signatureFile}
          onChange={(v) => setDocuments((d) => ({ ...d, signatureFile: v }))}
        />
        {errorBanner}
        {navRow({
          back: 2,
          nextLabel: "Save and continue",
          onNext: () => saveAndContinue({ documents }, 4),
        })}
      </KycShell>
    );
  }

  /* ---------- Step 4: nominee ---------- */
  if (stepNum === 4) {
    const setN = (i: number, k: keyof Nominee, v: string) =>
      setNominees((list) =>
        list.map((n, j) => (j === i ? { ...n, [k]: v } : n)),
      );

    function next() {
      const named = nominees.filter((n) => n.name.trim());
      if (named.length) {
        const total = named.reduce((s, n) => s + (Number(n.share) || 0), 0);
        if (total !== 100) {
          setFieldErrors({
            share: `Shares must add up to 100%. They add up to ${total}%.`,
          });
          return;
        }
      }
      setFieldErrors({});
      const [first, ...others] = named;
      saveAndContinue({ nominee: first ? { ...first, others } : {} }, 5);
    }

    return (
      <KycShell currentStep={4}>
        <StepOverline step={4} />
        <Heading>Nominee details</Heading>
        <Lead>
          Your nominee receives the account balance in your absence. You can add
          up to 3.
        </Lead>
        {nominees.map((n, i) => {
          const sfx = i === 0 ? "" : `-${i + 1}`;
          return (
            <fieldset key={i} className="m-0 flex flex-col gap-3 border-0 p-0">
              {i > 0 && (
                <legend className="mb-3 flex w-full items-center justify-between text-[0.875rem] font-semibold">
                  Nominee {i + 1}
                  <button
                    type="button"
                    className="bg-transparent text-[0.8125rem] font-semibold text-error"
                    onClick={() =>
                      setNominees((l) => l.filter((_, j) => j !== i))
                    }
                  >
                    Remove
                  </button>
                </legend>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id={`nomineeName${sfx}`}
                  label={
                    i === 0 ? "Nominee full name" : `Nominee ${i + 1} full name`
                  }
                >
                  <TextInput
                    id={`nomineeName${sfx}`}
                    value={n.name}
                    onChange={(e) => setN(i, "name", e.target.value)}
                  />
                </Field>
                <Field
                  id={`relation${sfx}`}
                  label={
                    i === 0 ? "Relationship" : `Nominee ${i + 1} relationship`
                  }
                >
                  <SelectInput
                    id={`relation${sfx}`}
                    value={n.relation}
                    onChange={(e) => setN(i, "relation", e.target.value)}
                  >
                    <option value="">Select</option>
                    {[
                      "Spouse",
                      "Mother",
                      "Father",
                      "Son",
                      "Daughter",
                      "Sibling",
                      "Other",
                    ].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </SelectInput>
                </Field>
                <Field
                  id={`nomineeDob${sfx}`}
                  label={
                    i === 0
                      ? "Nominee date of birth"
                      : `Nominee ${i + 1} date of birth`
                  }
                >
                  <TextInput
                    id={`nomineeDob${sfx}`}
                    type="date"
                    value={n.dob}
                    onChange={(e) => setN(i, "dob", e.target.value)}
                  />
                </Field>
                <Field
                  id={`share${sfx}`}
                  label={i === 0 ? "Share" : `Nominee ${i + 1} share`}
                >
                  <div className="flex h-[2.875rem] items-center rounded-[12px] border border-[#CBD3E1] bg-white px-3 focus-within:border-royal-blue focus-within:shadow-focus">
                    <input
                      id={`share${sfx}`}
                      inputMode="numeric"
                      value={n.share}
                      onChange={(e) =>
                        setN(
                          i,
                          "share",
                          e.target.value.replace(/\D/g, "").slice(0, 3),
                        )
                      }
                      className="min-w-0 flex-1 border-0 bg-transparent text-[0.9375rem] outline-none"
                    />
                    <span className="text-slate-600">%</span>
                  </div>
                </Field>
              </div>
            </fieldset>
          );
        })}
        {fieldErrors.share && (
          <span role="alert" className="text-[0.8125rem] text-error">
            {fieldErrors.share}
          </span>
        )}
        {nominees.length < 3 && (
          <button
            type="button"
            onClick={() =>
              setNominees((l) => [...l, { ...EMPTY_NOMINEE, share: "" }])
            }
            className="min-h-[2.5rem] self-start rounded-[8px] border border-dashed border-[#CBD3E1] bg-white px-3.5 text-[0.875rem] font-semibold text-royal-blue-ink"
          >
            + Add another nominee
          </button>
        )}
        {errorBanner}
        {navRow({ back: 3, nextLabel: "Review application", onNext: next })}
      </KycShell>
    );
  }

  /* ---------- Step 5: review ---------- */
  if (stepNum === 5) {
    const files = [
      documents.panFile,
      documents.aadhaarFile,
      documents.selfieFile,
      documents.signatureFile,
    ].filter(Boolean).length;
    const named = nominees.filter((n) => n.name);
    const rows: { title: string; detail: string; step?: number }[] = [
      {
        title: "Personal information",
        detail: [
          personal.panName,
          documents.panNumber && `PAN ${documents.panNumber}`,
          fmtDate(personal.dob),
        ]
          .filter(Boolean)
          .join(" · "),
        step: 1,
      },
      {
        title: "Address",
        detail: [
          [address.line1, address.line2].filter(Boolean).join(", "),
          [address.city, address.pincode].filter(Boolean).join(" "),
        ]
          .filter(Boolean)
          .join(", "),
        step: 2,
      },
      {
        title: "Documents",
        detail: `PAN, Aadhaar, selfie, signature · ${files} of 4${
          documents.aadhaarNumber
            ? ` · Aadhaar ending ${documents.aadhaarNumber.slice(-4)}`
            : ""
        }`,
        step: 3,
      },
      {
        title: "Nominee",
        detail: named.length
          ? named
              .map((n) =>
                [n.name, n.relation, n.share && `${n.share}%`]
                  .filter(Boolean)
                  .join(" · "),
              )
              .join("; ")
          : "Not added",
        step: 4,
      },
      {
        title: "Account",
        detail: "Savings account · opened when your KYC is approved",
      },
    ];
    return (
      <KycShell currentStep={5}>
        <StepOverline step={5} />
        <Heading>Review and submit</Heading>
        <div>
          {rows.map((r) => (
            <div
              key={r.title}
              className="flex items-center justify-between gap-3 border-b border-divider py-3.5"
            >
              <div className="min-w-0">
                <b className="text-[0.875rem] font-semibold">{r.title}</b>
                <div className="break-words text-[0.8125rem] text-slate-600">
                  {r.detail || "—"}
                </div>
              </div>
              {r.step && (
                <Link
                  href={`/onboarding/kyc/${r.step}`}
                  aria-label={`Edit ${r.title.toLowerCase()}`}
                  className="flex min-h-[2.25rem] flex-none items-center px-3 text-[0.8125rem] font-semibold text-royal-blue-ink no-underline hover:underline"
                >
                  Edit
                </Link>
              )}
            </div>
          ))}
        </div>
        <CheckRow id="declaration" checked={declared} onChange={setDeclared}>
          I declare that the information provided is true and I consent to
          Aadhaar-based e-KYC (simulated in this sandbox).
        </CheckRow>
        {errorBanner}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => router.push("/onboarding/kyc/4")}
          >
            Back
          </button>
          <button
            type="button"
            className={`${primaryButtonClass} flex-1`}
            onClick={submitKyc}
            disabled={!declared || saving}
          >
            {saving ? "Submitting…" : "Submit and e-sign (sandbox)"}
          </button>
        </div>
      </KycShell>
    );
  }

  return <KycDone />;
}

/** One document row: icon tile, title, state line, file picker (sandbox metadata only). */
function DocTile({
  id,
  title,
  detail,
  value,
  onChange,
  accept = "image/jpeg,image/png,application/pdf",
  children,
}: {
  id: string;
  title: string;
  detail?: string;
  value: string;
  onChange: (v: string) => void;
  accept?: string;
  children?: React.ReactNode;
}) {
  const [tooBig, setTooBig] = useState<string | null>(null);
  const state = tooBig ? "error" : value ? "done" : "empty";
  return (
    <div
      className={`flex flex-col gap-3 rounded-[12px] p-3.5 ${
        state === "error"
          ? "border-[1.5px] border-[#F5C2C1] bg-[#FFF8F8]"
          : "border border-border"
      }`}
    >
      <div className="flex items-center gap-3.5">
        <IconTile
          tone={state === "done" ? "green" : state === "error" ? "red" : "blue"}
          d={
            state === "done"
              ? ICON.check
              : state === "error"
                ? ICON.alert
                : ICON.upload
          }
        />
        <div className="min-w-0 flex-1">
          <b className="text-[0.875rem] font-semibold">{title}</b>
          <div
            className={`break-words text-[0.75rem] ${state === "error" ? "text-[#A52422]" : "text-slate-600"}`}
          >
            {tooBig ??
              (value
                ? `${value} · uploaded (sandbox)`
                : (detail ?? "Not added yet"))}
          </div>
        </div>
        <label
          htmlFor={id}
          className={`flex min-h-[2.25rem] flex-none cursor-pointer items-center rounded-[8px] px-3 text-[0.8125rem] font-semibold focus-within:shadow-focus ${
            state === "error"
              ? "bg-royal-blue text-white"
              : "border border-[#CBD3E1] bg-white text-ink-900"
          }`}
        >
          {state === "error" ? "Retake" : value ? "Replace" : "Choose file"}
          <span className="sr-only"> for {title}</span>
          <input
            id={id}
            type="file"
            accept={accept}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > MAX_FILE_BYTES) {
                setTooBig(`${f.name} is over 5 MB. Choose a smaller file.`);
                return;
              }
              setTooBig(null);
              onChange(`${f.name} · ${(f.size / 1024 / 1024).toFixed(1)} MB`);
            }}
          />
        </label>
      </div>
      {children}
    </div>
  );
}

/**
 * Step 6. Submission puts KYC into review; activation is a separate,
 * admin-driven status (ADR-0002/0003). So this screen only says "account is
 * ready" once the backend reports activation; otherwise it confirms receipt.
 */
function KycDone() {
  const [status, setStatus] = useState<KycStatusResponse | null>(null);
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);

  useEffect(() => {
    api.kyc
      .status()
      .then(setStatus)
      .catch(() => undefined);
    api.kyc
      .getDraft()
      .then(({ draft }) =>
        setName((draft?.personalInfo?.panName ?? "").split(" ")[0] ?? ""),
      )
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (status?.activated) {
      banking
        .accounts()
        .then((list) =>
          setAccount(list.find((a) => a.isPrimary) ?? list[0] ?? null),
        )
        .catch(() => undefined);
      banking
        .overview()
        .then((o) => {
          setName(o.customer.firstName);
          setCustomerId(o.customer.customerNumber);
        })
        .catch(() => undefined);
    }
  }, [status?.activated]);

  if (status?.activated) {
    return (
      <KycShell currentStep={6}>
        <SuccessHero title={`Your account is ready${name ? `, ${name}` : ""}`}>
          Your KYC is approved and your savings account is open.
        </SuccessHero>
        <DetailGrid
          items={[
            ["Account number", account?.accountNumberMasked ?? "—"],
            ["IFSC", account?.ifsc ?? "—"],
            ["Customer ID", customerId ?? "—"],
            ["KYC status", "Approved"],
          ]}
        />
        <Link href="/dashboard" className={primaryButtonClass}>
          Go to dashboard
        </Link>
      </KycShell>
    );
  }

  return (
    <KycShell currentStep={6}>
      <SuccessHero title="Submission received">
        We&apos;ve received your KYC information. Our team will review it, and
        you&apos;ll see the outcome on your status page.
      </SuccessHero>
      <DetailGrid
        items={[
          ["KYC status", "Pending review"],
          [
            "Reference",
            status?.latestKycSubmission?.id.slice(0, 8).toUpperCase() ?? "—",
          ],
          [
            "Email",
            status ? (status.emailVerified ? "Verified" : "Not verified") : "—",
          ],
          [
            "Mobile",
            status
              ? status.mobileVerified
                ? "Verified"
                : "Not verified"
              : "—",
          ],
        ]}
      />
      <Notice tone="warning">
        Your account opens once your KYC is approved. A NEXUS reviewer checks it
        first.
      </Notice>
      <Link href="/onboarding/status" className={primaryButtonClass}>
        View my status
      </Link>
    </KycShell>
  );
}
