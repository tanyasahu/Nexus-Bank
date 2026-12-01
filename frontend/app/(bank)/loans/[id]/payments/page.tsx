"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { formatINR } from "@/lib/money";
import { products, type LoanRepayment } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { Pagination } from "@/components/banking/activity-list";
import { Card } from "@/components/ui/card";
import { ErrorText, errorMessage } from "@/components/payments/shared";
import { LoansHeader } from "@/components/products/loans-nav";
import { TonePill, longDate } from "@/components/products/ui";

function repaymentStatus(r: LoanRepayment, comfort: boolean) {
  if (r.status === "SUCCESS") return { label: comfort ? "Paid" : "Paid", tone: "success" as const };
  return { label: "Didn’t go — not taken", tone: "failed" as const };
}

function failureReason(code: string | null): string {
  if (code === "INSUFFICIENT_FUNDS") return "Not enough money in the account. We’ll try again tomorrow — no penalty in the sandbox.";
  if (code === "ACCOUNT_CLOSED") return "The account is closed.";
  if (code === "ACCOUNT_RESTRICTED") return "Your account has a restriction, so the payment wasn’t taken. We’ll try again tomorrow.";
  return code ? code.replace(/_/g, " ").toLowerCase() : "";
}

/** Payment history: every collection attempt, paid or not taken (BR §2.14). */
export default function LoanPaymentsPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const pageSize = 20;
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: LoanRepayment[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    products.loans
      .repayments(params.id, page, pageSize)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [params.id, page]);

  return (
    <div>
      <LoansHeader tab="payments" loanId={params.id} />
      <Card className="p-5">
        <h2 className="text-h3 text-ink-900">Payment history</h2>
        <p className="mb-3 text-small text-body-secondary">Every EMI we tried to collect, and any foreclosure payment.</p>
        <ErrorText>{error}</ErrorText>
        {!data && !error && (
          <p role="status" className="text-small text-body-secondary">
            Loading payments…
          </p>
        )}
        {data && data.items.length === 0 && <p className="text-small text-body-secondary">No payments yet. Your first EMI is collected one month after the loan is paid out.</p>}
        {data && data.items.length > 0 && (
          <>
            <ul className="divide-y divide-border" data-testid="loan-payments">
              {data.items.map((r) => {
                const s = repaymentStatus(r, comfort);
                const failed = r.status === "FAILED";
                return (
                  <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-body font-medium text-ink-900">
                        {r.kind === "EMI" ? "EMI" : "Foreclosure"} · {longDate(r.attemptedOn)}
                      </p>
                      <p className="text-small text-body-secondary break-words">
                        Principal {formatINR(r.principalPaise)} · Interest {formatINR(r.interestPaise)}
                        {r.reference ? ` · ${r.reference}` : ""}
                      </p>
                      {failed && <p className="text-small text-error">{failureReason(r.failureCode)}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
                      <p className={cn("text-body font-semibold text-ink-900", failed && "line-through text-body-secondary")}>{formatINR(r.amountPaise)}</p>
                      <TonePill {...s} testId="repayment-status" />
                    </div>
                  </li>
                );
              })}
            </ul>
            <Pagination page={page} pageSize={pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
