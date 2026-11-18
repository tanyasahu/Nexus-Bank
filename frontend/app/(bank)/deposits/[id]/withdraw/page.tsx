"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Lock } from "lucide-react";
import { formatINR } from "@/lib/money";
import { products, type PrematureResult } from "@/lib/products-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { COMFORT_CONFIRM_PAISE, ConfirmTwice, ErrorText, Stepper, SummaryRows, Warning } from "@/components/payments/shared";
import { DepositsHeader } from "@/components/products/deposits-nav";
import { ActionFailed, LoadState, ProductOtp, longDate, pct, useLoad, useProductAction } from "@/components/products/ui";

const STEPS = ["Quote", "Authenticate", "Done"];

export default function PrematureWithdrawalPage({ params }: { params: { id: string } }) {
  const { comfort } = useBanking();
  const { data: d, error, loading, reload } = useLoad(() => products.deposits.get(params.id), [params.id]);
  const canQuote = !!d && d.status === "ACTIVE" && d.prematureAllowed;

  return (
    <div>
      <DepositsHeader tab="withdraw" depositId={params.id} />
      <LoadState error={error} loading={loading && !d} onRetry={reload} what="your deposit" />
      {d && !canQuote && (
        <Card className="max-w-2xl space-y-3 p-6" data-testid="withdraw-unavailable">
          <Lock className="h-8 w-8 text-ink-700" aria-hidden />
          <h2 className="text-h2 text-ink-900">Early withdrawal isn’t available</h2>
          <p className="text-body text-ink-700">
            {d.status !== "ACTIVE"
              ? "This deposit is already closed."
              : d.product === "TAX_SAVER_FD"
                ? `Tax Saver FDs can’t be withdrawn early. Locked until ${longDate(d.lockedUntil ?? d.maturityDate)}.`
                : `Locked until ${longDate(d.lockedUntil ?? d.maturityDate)}.`}
          </p>
          <Button asChild variant="secondary">
            <Link href={`/deposits/${d.id}`}>Back to deposit</Link>
          </Button>
        </Card>
      )}
      {d && canQuote && <Withdraw depositId={d.id} name={d.productName} number={d.depositNumber} comfort={comfort} />}
    </div>
  );
}

function Withdraw({ depositId, name, number, comfort }: { depositId: string; name: string; number: string; comfort: boolean }) {
  const { data: quote, error, loading, reload } = useLoad(() => products.deposits.prematureQuote(depositId), [depositId]);
  const action = useProductAction<PrematureResult>();
  const [confirmLarge, setConfirmLarge] = useState(false);
  const outcome = action.outcome;
  const needsConfirm = comfort && (quote?.payoutPaise ?? 0) > COMFORT_CONFIRM_PAISE;

  return (
    <>
      <h2 className="mb-4 text-h2 text-ink-900 break-words">
        Close {name} <span className="font-mono text-body text-body-secondary">{number}</span> early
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
            <div className="space-y-4 text-center" data-testid="withdraw-done">
              <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
              <p className="text-display text-deep-navy">Deposit closed</p>
              <p className="text-body text-ink-700" data-testid="withdraw-credited">
                {formatINR(outcome.result.payoutPaise)} credited to {outcome.result.creditedToAccountMasked}.
              </p>
              <Button asChild>
                <Link href="/deposits">My deposits</Link>
              </Button>
            </div>
          ) : action.created ? (
            <ProductOtp action={action} submitLabel="Confirm and close deposit" />
          ) : (
            <div className="space-y-5">
              <LoadState error={error} loading={loading && !quote} onRetry={reload} what="today’s amount" />
              {quote && (
                <>
                  <h3 className="text-h3 text-ink-900">If you close it today ({longDate(quote.asOf)})</h3>
                  <SummaryRows
                    rows={[
                      ["Days held", String(quote.daysHeld)],
                      ["Rate applied (1% less than usual)", `${pct(quote.appliedRateBps)} p.a.`],
                      ["Interest worked out again", formatINR(quote.recomputedInterestPaise)],
                      ["Interest already added", formatINR(quote.interestAlreadyCreditedPaise)],
                      ["Interest already paid to you", formatINR(quote.interestAlreadyPaidOutPaise)],
                      ["You get", <strong key="p" data-testid="withdraw-payout">{formatINR(quote.payoutPaise)}</strong>],
                    ]}
                  />
                  {quote.daysHeld < 7 && <p className="text-small text-ink-700">Deposits held for less than 7 days earn no interest.</p>}
                  <Warning>The whole deposit is closed. This can’t be undone.</Warning>
                  {needsConfirm && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={quote.payoutPaise} />}
                  <ErrorText>{action.error}</ErrorText>
                  <Button
                    disabled={needsConfirm && !confirmLarge}
                    loading={action.submitting}
                    loadingText="Processing…"
                    onClick={() => void action.create((key) => products.deposits.withdraw(depositId, key))}
                  >
                    Close deposit and get {formatINR(quote.payoutPaise)}
                  </Button>
                </>
              )}
            </div>
          )}
        </Card>
        <aside className="space-y-4">
          <p className="rounded-card border border-border bg-white p-3 text-small text-ink-700">NEXUS will never call you to ask for this OTP.</p>
          <CallUsNote text="Not sure? Call us before you withdraw" />
        </aside>
      </div>
    </>
  );
}
