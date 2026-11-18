"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatINR, newIdempotencyKey, parseRupeesToPaise } from "@/lib/money";
import { products, type ApplicationSummary, type EmploymentType } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorText, errorMessage } from "@/components/payments/shared";
import { CardsHeader } from "@/components/products/cards-nav";
import { EMPLOYMENT_OPTIONS, LoadState, TonePill, applicationStatusText, useLoad } from "@/components/products/ui";

export default function ApplyForCardPage() {
  const { comfort } = useBanking();
  const { data: catalogue, error, loading, reload } = useLoad(() => products.cards.products(), []);
  const [employment, setEmployment] = useState<EmploymentType | null>(null);
  const [incomeText, setIncomeText] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ApplicationSummary | null>(null);
  const keyRef = useRef<string | null>(null);

  const credit = (catalogue ?? []).filter((p) => p.kind === "CREDIT");
  const signature = credit.find((p) => p.code === "CC_SIGNATURE" && p.available);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const income = parseRupeesToPaise(incomeText);
    if (!employment) return setFormError("Choose your employment type.");
    if (!income || income < 100000) return setFormError("Enter your monthly income — at least ₹1,000.");
    if (!consent) return setFormError("Please tick the box to agree this is a sandbox application.");
    setFormError(null);
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    try {
      setSubmitted(await products.cards.apply({ productCode: "CC_SIGNATURE", employmentType: employment, monthlyIncomePaise: income, consent: true }, keyRef.current));
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <CardsHeader tab="apply" />
      <LoadState error={error} loading={loading && !catalogue} onRetry={reload} what="cards" />
      {catalogue && (
        <div className="grid max-w-5xl gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="min-w-0 p-5 sm:p-6">
            {submitted ? (
              <div className="space-y-4" data-testid="application-submitted">
                <CheckCircle2 className="h-12 w-12 text-success" aria-hidden />
                <h2 className="text-h2 text-ink-900">Application received</h2>
                <p className="text-body text-ink-700">
                  Your reference is <strong className="font-mono" data-testid="application-reference">{submitted.reference}</strong>. Our team reviews it — you can follow
                  it under Track application.
                </p>
                <TonePill {...applicationStatusText(submitted.status, comfort)} />
                <div className="flex flex-wrap gap-3">
                  <Button asChild>
                    <Link href={`/loans/applications/${submitted.id}`}>Track application</Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link href="/cards">My cards</Link>
                  </Button>
                </div>
              </div>
            ) : !signature ? (
              <p className="text-body text-ink-900">No credit card is open for applications right now.</p>
            ) : (
              <form className="space-y-5" onSubmit={submit} noValidate>
                <h2 className="text-h2 text-ink-900">Apply for the {signature.name}</h2>
                <p className="text-small text-body-secondary">
                  {formatINR(signature.joiningFeePaise, { whole: true })} joining fee · {signature.interestText}. Interest and late fees are not charged in this
                  sandbox. No documents needed.
                </p>
                <fieldset className="space-y-2">
                  <legend className="mb-1 text-small font-medium text-ink-900">Employment type</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {EMPLOYMENT_OPTIONS.map(([code, label]) => (
                      <label
                        key={code}
                        htmlFor={`emp-${code}`}
                        className={cn("flex cursor-pointer items-center gap-3 rounded-control border p-3", employment === code ? "border-royal-blue bg-[#EEF2FF]" : "border-border")}
                      >
                        <input type="radio" id={`emp-${code}`} name="employment" checked={employment === code} onChange={() => setEmployment(code)} className="h-4 w-4 accent-royal-blue" />
                        <span className="text-body text-ink-900">{label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="space-y-2">
                  <Label htmlFor="income">Monthly income (₹)</Label>
                  <Input id="income" inputMode="numeric" value={incomeText} onChange={(e) => setIncomeText(e.target.value)} placeholder="e.g. 60000" />
                </div>
                <label htmlFor="consent" className="flex items-start gap-3">
                  <input type="checkbox" id="consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-5 w-5 accent-royal-blue" />
                  <span className="text-body text-ink-900">I agree this is a sandbox application</span>
                </label>
                <ErrorText>{formError}</ErrorText>
                <Button type="submit" loading={busy} loadingText="Submitting…">
                  Submit application
                </Button>
              </form>
            )}
          </Card>
          <aside className="space-y-4">
            {credit.map((p) => (
              <Card key={p.code} className={cn("p-5 space-y-1", !p.available && "border-dashed")} data-testid="card-product">
                <h3 className="text-h3 text-ink-900">{p.name}</h3>
                <p className="text-small text-body-secondary">
                  {formatINR(p.joiningFeePaise, { whole: true })} {p.available ? "joining fee" : "fee"} · {p.available ? p.interestText : "invite only"}
                </p>
                {!p.available && <p className="text-small text-ink-700">{p.unavailableReason ?? "Invite only — not available in the sandbox"}</p>}
              </Card>
            ))}
            <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">
              Debit cards come with every savings, salary and current account — you don’t need to apply.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
