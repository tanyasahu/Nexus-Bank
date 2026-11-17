"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { formatDate, formatINR } from "@/lib/money";
import { banking, type Beneficiary } from "@/lib/banking-api";
import { CallUsNote, PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, errorMessage } from "@/components/payments/shared";

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/i;

export default function BeneficiariesPage() {
  return (
    <Suspense fallback={<p className="text-body-secondary">Loading…</p>}>
      <Beneficiaries />
    </Suspense>
  );
}

function Beneficiaries() {
  const params = useSearchParams();
  const [list, setList] = useState<Beneficiary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(params.get("add") === "1");
  const [added, setAdded] = useState<Beneficiary | null>(null);

  const load = useCallback(() => {
    banking
      .beneficiaries()
      .then(setList)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <div>
      <PageHeader
        title="Beneficiaries"
        subtitle="People you send money to"
        actions={
          !adding && (
            <Button
              onClick={() => {
                setAdded(null);
                setAdding(true);
              }}
            >
              Add a new person
            </Button>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4 min-w-0">
          {added && (
            <p role="status" className="rounded-control border border-success/30 bg-[#E6F4EE] p-3 text-small text-ink-900">
              {added.name} added.{" "}
              {added.remainingCoolingLimitPaise != null &&
                `You can transfer up to ${formatINR(added.remainingCoolingLimitPaise, { whole: true })} in the first 24 hours.`}
            </p>
          )}
          {adding && (
            <AddForm
              onCancel={() => setAdding(false)}
              onAdded={(b) => {
                setAdded(b);
                setAdding(false);
                load();
              }}
            />
          )}
          <ErrorText>{error}</ErrorText>
          {!list && !error && <p className="text-body-secondary">Loading…</p>}
          {list && list.length === 0 && (
            <Card className="p-8 text-center">
              <p className="text-h3 text-ink-900">No beneficiaries yet</p>
              <p className="text-small text-body-secondary">Add a payee to send money with</p>
            </Card>
          )}
          <ul className="space-y-3">
            {list?.map((b) => (
              <BeneficiaryRow key={b.id} b={b} onRemoved={load} />
            ))}
          </ul>
        </div>
        <aside>
          <CallUsNote />
        </aside>
      </div>
    </div>
  );
}

function BeneficiaryRow({ b, onRemoved }: { b: Beneficiary; onRemoved: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cooling = b.coolingUntil && new Date(b.coolingUntil) > new Date();
  const label = b.nickname ? `${b.nickname} (${b.name})` : b.name;

  return (
    <li>
      <Card className="p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-body font-semibold text-ink-900">{label}</p>
            <p className="text-small text-body-secondary break-all">
              {b.bankName} · {b.accountNumberMasked} · {b.ifsc}
            </p>
            {cooling && (
              <p className="mt-1 text-small text-warning">
                New — up to {formatINR(b.remainingCoolingLimitPaise ?? 0, { whole: true })} left until {formatDate(b.coolingUntil!, true)}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button asChild size="sm">
              <Link href={`/payments/transfer?beneficiary=${b.id}`} aria-label={`Send money to ${b.name}`}>
                Send
              </Link>
            </Button>
            {!confirming && (
              <Button size="sm" variant="secondary" onClick={() => setConfirming(true)} aria-label={`Remove ${b.name}`}>
                Remove
              </Button>
            )}
          </div>
        </div>
        {confirming && (
          <div className="flex flex-col gap-2 rounded-control border border-error/30 bg-[#FBE9E8] p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-small text-ink-900">Remove {b.name}? You can add them again later.</p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
                Keep
              </Button>
              <Button
                size="sm"
                variant="danger"
                loading={busy}
                loadingText="Removing…"
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await banking.removeBeneficiary(b.id);
                    onRemoved();
                  } catch (e) {
                    setError(errorMessage(e));
                    setBusy(false);
                  }
                }}
              >
                Yes, remove
              </Button>
            </div>
          </div>
        )}
        <ErrorText>{error}</ErrorText>
      </Card>
    </li>
  );
}

function AddForm({ onCancel, onAdded }: { onCancel: () => void; onAdded: (b: Beneficiary) => void }) {
  const [kind, setKind] = useState<"INTERNAL" | "EXTERNAL">("INTERNAL");
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [acct, setAcct] = useState("");
  const [acct2, setAcct2] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [holder, setHolder] = useState<{ name: string; bankName: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ifscTouched, setIfscTouched] = useState(false);

  const ifscInvalid = ifscTouched && ifsc.length > 0 && !IFSC_RE.test(ifsc);
  const mismatch = acct2.length > 0 && acct !== acct2;

  const check = async () => {
    setChecking(true);
    setError(null);
    setHolder(null);
    try {
      setHolder(await banking.lookupAccount(acct.trim()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (kind === "EXTERNAL") {
      if (!IFSC_RE.test(ifsc)) {
        setIfscTouched(true);
        return;
      }
      if (acct !== acct2) return setError("The account numbers don’t match.");
    } else if (!holder) {
      return setError("Check the name before saving.");
    }
    setSaving(true);
    try {
      const b = await banking.addBeneficiary(
        kind === "INTERNAL"
          ? { kind, accountNumber: acct.trim(), nickname: nickname.trim() || undefined }
          : { kind, name: name.trim(), accountNumber: acct.trim(), ifsc: ifsc.toUpperCase(), nickname: nickname.trim() || undefined },
      );
      onAdded(b);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 sm:p-6">
      <form className="space-y-4" onSubmit={save}>
        <h2 className="text-h2 text-ink-900">Add a new person</h2>
        <div role="radiogroup" aria-label="Where is their account?" className="grid grid-cols-2 gap-2">
          {(
            [
              ["INTERNAL", "NEXUS account"],
              ["EXTERNAL", "Other bank"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => {
                setKind(k);
                setHolder(null);
                setError(null);
              }}
              className={cn("min-h-control rounded-control border px-3 text-body", kind === k ? "border-royal-blue bg-[#EEF2FF] font-semibold text-ink-900" : "border-border text-ink-700")}
            >
              {l}
            </button>
          ))}
        </div>

        {kind === "EXTERNAL" && (
          <div className="space-y-2">
            <Label htmlFor="ben-name">Beneficiary name</Label>
            <Input id="ben-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="ben-account">Account number</Label>
          <div className="flex gap-2">
            <Input
              id="ben-account"
              inputMode="numeric"
              value={acct}
              onChange={(e) => {
                setAcct(e.target.value.replace(/\s/g, ""));
                setHolder(null);
              }}
              required
            />
            {kind === "INTERNAL" && (
              <Button type="button" variant="secondary" onClick={check} loading={checking} loadingText="Checking…" disabled={!acct}>
                Check name
              </Button>
            )}
          </div>
          {holder && (
            <p className="text-small text-success" role="status">
              Account holder: <strong>{holder.name}</strong> · {holder.bankName}
            </p>
          )}
        </div>
        {kind === "EXTERNAL" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="ben-account-confirm">Confirm account number</Label>
              <Input
                id="ben-account-confirm"
                inputMode="numeric"
                value={acct2}
                onChange={(e) => setAcct2(e.target.value.replace(/\s/g, ""))}
                error={mismatch}
                aria-describedby={mismatch ? "acct-mismatch" : undefined}
                required
              />
              {mismatch && (
                <p id="acct-mismatch" className="text-small text-error" role="alert">
                  The account numbers don’t match.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ben-ifsc">IFSC code</Label>
              <Input
                id="ben-ifsc"
                maxLength={11}
                value={ifsc}
                onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                onBlur={() => setIfscTouched(true)}
                error={ifscInvalid}
                aria-describedby="ifsc-help"
                required
              />
              <p id="ifsc-help" className={cn("text-small", ifscInvalid ? "text-error" : "text-body-secondary")} role={ifscInvalid ? "alert" : undefined}>
                Enter an 11-character IFSC. 5th character must be 0.
              </p>
            </div>
          </>
        )}
        <div className="space-y-2">
          <Label htmlFor="ben-nickname">Nickname (optional)</Label>
          <Input id="ben-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={40} />
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} loadingText="Saving…" disabled={kind === "INTERNAL" && !holder}>
            Save beneficiary
          </Button>
        </div>
      </form>
    </Card>
  );
}
