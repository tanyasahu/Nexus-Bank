"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { formatINR } from "@/lib/money";
import { products, type ForeclosureResult } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AccountPicker, COMFORT_CONFIRM_PAISE, ConfirmTwice, ErrorText, Stepper, SummaryRows, accountTypeLabel } from "@/components/payments/shared";
import { LoansHeader } from "@/components/products/loans-nav";
import { ActionFailed, LoadState, ProductOtp, longDate, pct, useLoad, useProductAction } from "@/components/products/ui";

const STEPS = ["Quote", "Authenticate", "Done"];

/** DERIVED screen (TD §12): foreclosure quote → OTP → closed. The amount is recomputed at confirm (ADR-0023 §8). */
export default function ForecloseLoanPage({ params }: { params: { id: string } }) {
  const { overview, comfort } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const { data: loan, error: loanError, loading: loanLoading, reload: reloadLoan } = useLoad(() => products.loans.get(params.id), [params.id]);
  const { data: quote, error, loading, reload } = useLoad(() => products.loans.foreclosureQuote(params.id), [params.id]);
  const action = useProductAction<ForeclosureResult>();
  const [fromId, setFromId] = useState("");
  const [confirmLarge, setConfirmLarge] = useState(false);
  const from = fromId || loan?.repaymentAccount.id || accounts.find((a) => a.isPrimary)?.id || accounts[0]?.id || "";
  const fromAccount = accounts.find((a) => a.id === from);
  const outcome = action.outcome;
  const needsConfirm = comfort && (quote?.totalPaise ?? 0) > COMFORT_CONFIRM_PAISE;

  return (
    <div>
      <LoansHeader tab="details" loanId={params.id} />
      <LoadState error={loanError} loading={loanLoading && !loan} onRetry={reloadLoan} what="your loan" />
      {loan && (
        <>
          <h2 className="mb-4 text-h2 text-ink-900">
            Foreclose {loan.productName} <span className="font-mono text-body text-body-secondary">{loan.loanNumber}</span>
          </h2>
          <Stepper steps={STEPS} current={outcome?.status === "DONE" ? 2 : action.created ? 1 : 0} />
          <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="min-w-0 p-5 sm:p-6">
              {outcome?.status === "FAILED" ? (
                <ActionFailed
                  code={outcome.failureCode}
                  onRestart={() => {
                    action.reset();
                    void reload();
                  }}
                />
              ) : outcome?.status === "DONE" && outcome.result ? (
                <div className="space-y-4 text-center" data-testid="foreclose-done">
                  <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
                  <p className="text-display text-deep-navy">Your loan is closed</p>
                  <p className="text-body text-ink-700">
                    {formatINR(outcome.result.paidPaise)} paid{fromAccount ? ` from ${accountTypeLabel(fromAccount)}` : ""}. No more EMIs will be taken.
                  </p>
                  <p className="text-small text-body-secondary">
                    Reference <span className="font-mono">{outcome.result.reference}</span>
                  </p>
                  <Button asChild>
                    <Link href={`/loans/${loan.id}`}>Back to loan details</Link>
                  </Button>
                </div>
              ) : action.created ? (
                <ProductOtp action={action} submitLabel="Confirm and close loan" />
              ) : loan.status === "CLOSED" ? (
                <p className="text-body text-ink-900">This loan is already closed.</p>
              ) : (
                <div className="space-y-5">
                  <LoadState error={error} loading={loading && !quote} onRetry={reload} what="today’s amount" />
                  {quote && (
                    <>
                      <h3 className="text-h3 text-ink-900">To close the loan today ({longDate(quote.asOf)})</h3>
                      <SummaryRows
                        rows={[
                          ["Outstanding principal", formatINR(quote.outstandingPrincipalPaise)],
                          ["Interest on EMIs due and not yet paid", formatINR(quote.dueUnpaidInterestPaise)],
                          [
                            `Interest for ${quote.brokenPeriodDays} ${quote.brokenPeriodDays === 1 ? "day" : "days"} since the last due date`,
                            formatINR(quote.brokenPeriodInterestPaise),
                          ],
                          ["Foreclosure fee", "No fee"],
                          ["Total to pay", <strong key="t" data-testid="foreclose-total">{formatINR(quote.totalPaise)}</strong>],
                        ]}
                      />
                      <p className="text-small text-body-secondary">
                        Rate {pct(loan.rateBps)} p.a. The amount is worked out again when you confirm, so it matches the day you pay.
                      </p>
                      <AccountPicker value={from} onChange={setFromId} label="Pay from" id="foreclose-from" />
                      {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={quote.totalPaise} />}
                      <ErrorText>{action.error}</ErrorText>
                      <Button
                        disabled={(needsConfirm && !confirmLarge) || !from}
                        loading={action.submitting}
                        loadingText="Processing…"
                        onClick={() => void action.create((key) => products.loans.foreclose(loan.id, from, key))}
                      >
                        Pay {formatINR(quote.totalPaise)} and close loan
                      </Button>
                    </>
                  )}
                </div>
              )}
            </Card>
            <aside className="space-y-4">
              <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">NEXUS will never call you to ask for this OTP.</p>
              <CallUsNote text="Not sure? Call us before you pay" />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
