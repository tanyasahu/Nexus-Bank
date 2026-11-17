"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatINR } from "@/lib/money";
import { products, type LoanSummary, type SandboxScore } from "@/lib/products-api";
import { PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { RouteTabs } from "./ui";

export type LoansTab = "marketplace" | "emi" | "apply" | "applications" | "details" | "payments" | "other";

export const SCORE_TOOLTIP = "A simulated credit score for this demo. No credit bureau was contacted.";

/** "Sandbox score 784" — never "CIBIL" (ADR-0022). */
export function ScoreLabel({ score }: { score: number }) {
  return (
    <span title={SCORE_TOOLTIP} className="underline decoration-dotted underline-offset-2" data-testid="sandbox-score">
      Sandbox score {score}
    </span>
  );
}

/**
 * Loans header ("2 active loans · ₹39,54,580 outstanding · Sandbox score 784")
 * and the design's tab bar: Loan marketplace / EMI & eligibility / Apply /
 * Track application / Loan details / Payment history.
 */
export function LoansHeader({ tab, loanId }: { tab: LoansTab; loanId?: string }) {
  const [loans, setLoans] = useState<LoanSummary[] | null>(null);
  const [score, setScore] = useState<SandboxScore | null>(null);
  useEffect(() => {
    products.loans.list().then(setLoans).catch(() => setLoans(null));
    products.sandboxScore().then(setScore).catch(() => setScore(null));
  }, []);
  const active = (loans ?? []).filter((l) => l.status === "ACTIVE");
  const outstanding = active.reduce((s, l) => s + l.outstandingPrincipalPaise, 0);
  const id = loanId ?? active[0]?.id ?? loans?.[0]?.id ?? null;
  const hint = "You have no loans yet";

  const subtitle =
    loans || score ? (
      <>
        {loans && (
          <>
            {active.length} active {active.length === 1 ? "loan" : "loans"} · {formatINR(outstanding, { whole: true })} outstanding
          </>
        )}
        {loans && score && " · "}
        {score && <ScoreLabel score={score.score} />}
      </>
    ) : undefined;

  return (
    <>
      <PageHeader
        title="Loans"
        subtitle={subtitle}
        actions={
          <Button asChild>
            <Link href="/loans/apply">Apply for a loan</Link>
          </Button>
        }
      />
      <RouteTabs
        label="Loans sections"
        tabs={[
          { label: "Loan marketplace", href: "/loans", active: tab === "marketplace" },
          { label: "EMI & eligibility", href: "/loans/emi", active: tab === "emi" },
          { label: "Apply", href: "/loans/apply", active: tab === "apply" },
          { label: "Track application", href: "/loans/applications", active: tab === "applications" },
          { label: "Loan details", href: id ? `/loans/${id}` : null, active: tab === "details", hint },
          { label: "Payment history", href: id ? `/loans/${id}/payments` : null, active: tab === "payments", hint },
        ]}
      />
    </>
  );
}
