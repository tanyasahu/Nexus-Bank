"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { formatDate, formatINR, newIdempotencyKey, parseRupeesToPaise } from "@/lib/money";
import { banking, failureText, type Beneficiary, type OtpChallenge, type Schedule } from "@/lib/banking-api";
import { useBanking } from "@/components/shell/banking-context";
import { CallUsNote, Money, OtpStep } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AccountPicker,
  COMFORT_CONFIRM_PAISE,
  ConfirmTwice,
  ErrorText,
  FIRST_PAYMENT_WARNING,
  Warning,
  errorMessage,
  earliestScheduleDate,
  modeLabel,
} from "./shared";

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

function cadence(s: Schedule) {
  if (s.frequency === "ONCE") return `One-time · ${modeLabel(s.mode)}`;
  if (s.frequency === "MONTHLY") return `Monthly on the ${ordinal(s.dayOfMonth)} · ${modeLabel(s.mode)}`;
  return `Quarterly · ${modeLabel(s.mode)}`;
}

function remaining(s: Schedule) {
  if (s.status === "PAUSED") return "Paused by you";
  if (s.runsTotal == null) return "No end date";
  return `${s.runsTotal - s.runsDone} of ${s.runsTotal} left`;
}

const STATUS_LABEL: Record<Schedule["status"], string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  AWAITING_OTP: "Waiting for code",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
};

export function ScheduleCard({ s, onChange }: { s: Schedule; onChange: (s: Schedule) => void }) {
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [amount, setAmount] = useState(String(s.amountPaise / 100));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = s.status === "ACTIVE" || s.status === "PAUSED";

  const patch = async (p: Parameters<typeof banking.updateSchedule>[1]) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await banking.updateSchedule(s.id, p));
      setEditing(false);
      setCancelling(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 space-y-2" data-testid="schedule-card">
      <div className="flex items-start justify-between gap-2">
        <p className="text-body font-semibold text-ink-900">
          {s.beneficiaryName}
          {s.remarks ? ` · ${s.remarks}` : ""}
        </p>
        <span
          className={cn(
            "rounded-pill px-2.5 py-0.5 text-small font-medium whitespace-nowrap",
            s.status === "ACTIVE" ? "bg-[#E6F4EE] text-success" : s.status === "PAUSED" ? "bg-[#FDF3E3] text-warning" : "bg-canvas text-ink-700",
          )}
        >
          {STATUS_LABEL[s.status]}
        </span>
      </div>
      <p className="text-h2 text-deep-navy">
        <Money paise={s.amountPaise} whole />
      </p>
      <p className="text-small text-ink-700">{cadence(s)}</p>
      <p className="text-small text-body-secondary">
        From {s.fromAccountMasked}
        {live && ` · Next on ${formatDate(s.nextRunAt)}`} · {remaining(s)}
      </p>

      {editing && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const p = parseRupeesToPaise(amount);
            if (!p) return setError("Enter an amount, like 25000.");
            void patch({ amountPaise: p });
          }}
        >
          <Label htmlFor={`sched-amount-${s.id}`}>New amount (₹)</Label>
          <Input id={`sched-amount-${s.id}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={busy} loadingText="Saving…">
              Save amount
            </Button>
          </div>
        </form>
      )}

      {cancelling && (
        <div className="space-y-2 rounded-control border border-error/30 bg-[#FBE9E8] p-3">
          <p className="text-small text-ink-900">Stop all future transfers to {s.beneficiaryName}? This can’t be undone.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setCancelling(false)} disabled={busy}>
              Keep it
            </Button>
            <Button size="sm" variant="danger" loading={busy} loadingText="Cancelling…" onClick={() => patch({ status: "CANCELLED" })}>
              Yes, cancel
            </Button>
          </div>
        </div>
      )}

      {live && !editing && !cancelling && (
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <Button variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit amount for ${s.beneficiaryName}`}>
            Edit
          </Button>
          {s.status === "ACTIVE" ? (
            <Button variant="ghost" disabled={busy} onClick={() => patch({ status: "PAUSED" })} aria-label={`Pause transfer to ${s.beneficiaryName}`}>
              Pause
            </Button>
          ) : (
            <Button variant="ghost" disabled={busy} onClick={() => patch({ status: "ACTIVE" })} aria-label={`Resume transfer to ${s.beneficiaryName}`}>
              Resume
            </Button>
          )}
          <Button variant="ghost" className="ml-auto text-error" onClick={() => setCancelling(true)} aria-label={`Cancel transfer to ${s.beneficiaryName}`}>
            Cancel
          </Button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

export function ScheduleForm({ onDone }: { onDone: (s: Schedule) => void }) {
  const { overview, comfort } = useBanking();
  const accounts = overview.accounts.filter((a) => a.status === "ACTIVE");
  const [bens, setBens] = useState<Beneficiary[]>([]);
  const [benId, setBenId] = useState("");
  const [fromId, setFromId] = useState(accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? "");
  const [mode, setMode] = useState<"NEFT" | "IMPS" | "RTGS">("NEFT");
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState<Schedule["frequency"]>("MONTHLY");
  const [startDate, setStartDate] = useState(earliestScheduleDate());
  const [endless, setEndless] = useState(false);
  const [runs, setRuns] = useState("12");
  const [remarks, setRemarks] = useState("");
  const [challenge, setChallenge] = useState<(OtpChallenge & { scheduleId: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirmLarge, setConfirmLarge] = useState(false);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    banking
      .beneficiaries()
      .then((l) => {
        setBens(l);
        setBenId((v) => v || l[0]?.id || "");
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const ben = bens.find((b) => b.id === benId);
  const internal = ben?.kind === "INTERNAL";
  const amountPaise = parseRupeesToPaise(amount);
  // Comfort safeguards (BR §2.11): second confirmation above ₹50,000; warn on a new payee.
  const needsConfirm = comfort && (amountPaise ?? 0) > COMFORT_CONFIRM_PAISE;
  const newPayee = !!ben?.coolingUntil && new Date(ben.coolingUntil) > new Date();

  // Any edit to the form makes it a different schedule request.
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    keyRef.current = null;
    setConfirmLarge(false);
    set(v);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!ben) return setError("Choose who to pay.");
    if (!amountPaise) return setError("Enter an amount, like 25000.");
    if (needsConfirm && !confirmLarge) return setError("Please tick the box to confirm this amount.");
    if (startDate < earliestScheduleDate()) return setError("Choose a start date from today onwards. Transfers run at 9 am, so after 9 am the earliest is tomorrow.");
    const runsTotal = frequency === "ONCE" ? 1 : endless ? undefined : Number(runs);
    if (runsTotal !== undefined && (!Number.isInteger(runsTotal) || runsTotal < 1)) return setError("Enter how many transfers, like 12.");
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setError(null);
    try {
      const c = await banking.createSchedule(
        { fromAccountId: fromId, beneficiaryId: ben.id, mode: internal ? "INTERNAL" : mode, amountPaise, frequency, startDate, runsTotal, remarks: remarks.trim() || undefined },
        keyRef.current,
      );
      setChallenge(c);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <Card className="p-5 space-y-3">
        <p role="alert" data-testid="schedule-failed" className="rounded-control border border-error/30 bg-[#FBE9E8] p-3 text-body text-error">
          {failed}
        </p>
        <p className="text-small text-body-secondary">No money will be sent. You can set it up again with a new code.</p>
        <Button
          variant="secondary"
          onClick={() => {
            setFailed(null);
            setChallenge(null);
            setError(null);
            keyRef.current = null;
          }}
        >
          Set it up again
        </Button>
        <CallUsNote />
      </Card>
    );
  }

  if (challenge) {
    return (
      <Card className="p-5 space-y-3">
        <h3 className="text-h3 text-ink-900">Confirm your scheduled transfer</h3>
        <OtpStep
          devOtp={challenge.devOtp}
          expiresAt={challenge.otpExpiresAt}
          submitting={busy}
          error={error}
          submitLabel="Confirm schedule"
          onResend={async () => {
            setError(null);
            try {
              const c = await banking.resendScheduleOtp(challenge.scheduleId);
              setChallenge({ ...challenge, ...c });
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
          onSubmit={async (otp) => {
            if (busy) return;
            setBusy(true);
            setError(null);
            try {
              const s = await banking.confirmSchedule(challenge.scheduleId, otp);
              if (s.status === "CANCELLED") {
                const why = s.failureReason ? failureText(s.failureReason) : "authentication failed";
                setFailed(`Schedule not set up — ${why}.`);
              } else {
                onDone(s);
              }
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        />
        <CallUsNote />
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <form className="space-y-4" onSubmit={submit}>
        <h3 className="text-h3 text-ink-900">Schedule a transfer</h3>
        <div className="space-y-2">
          <Label htmlFor="sched-ben">Pay to</Label>
          <select id="sched-ben" className="h-11 w-full rounded-control border border-border bg-white px-3 text-body" value={benId} onChange={(e) => touch(setBenId)(e.target.value)}>
            {bens.length === 0 && <option value="">No beneficiaries yet</option>}
            {bens.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nickname || b.name} · {b.accountNumberMasked}
              </option>
            ))}
          </select>
        </div>
        <AccountPicker id="sched-from" value={fromId} onChange={touch(setFromId)} />
        {internal ? (
          <p className="text-small text-body-secondary">NEXUS to NEXUS — instant, free.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="sched-mode">Transfer mode</Label>
            <select id="sched-mode" className="h-11 w-full rounded-control border border-border bg-white px-3 text-body" value={mode} onChange={(e) => touch(setMode)(e.target.value as typeof mode)}>
              <option value="NEFT">NEFT — any amount, free</option>
              <option value="IMPS">IMPS — up to ₹5,00,000, ₹5.90 fee</option>
              <option value="RTGS">RTGS — ₹2,00,000 and above</option>
            </select>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="sched-amount">Amount (₹)</Label>
          <Input id="sched-amount" inputMode="decimal" value={amount} onChange={(e) => touch(setAmount)(e.target.value)} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sched-frequency">How often</Label>
          <select id="sched-frequency" className="h-11 w-full rounded-control border border-border bg-white px-3 text-body" value={frequency} onChange={(e) => touch(setFrequency)(e.target.value as Schedule["frequency"])}>
            <option value="ONCE">Once</option>
            <option value="MONTHLY">Monthly</option>
            <option value="QUARTERLY">Quarterly</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="sched-start">Schedule date</Label>
          <Input id="sched-start" type="date" min={earliestScheduleDate()} value={startDate} onChange={(e) => touch(setStartDate)(e.target.value)} required />
        </div>
        {frequency !== "ONCE" && (
          <div className="space-y-2">
            <Label htmlFor="sched-runs">Number of transfers</Label>
            <Input id="sched-runs" inputMode="numeric" value={runs} disabled={endless} onChange={(e) => touch(setRuns)(e.target.value.replace(/\D/g, ""))} />
            <label htmlFor="sched-endless" className="flex items-center gap-2 text-small text-ink-700">
              <input id="sched-endless" type="checkbox" checked={endless} onChange={(e) => touch(setEndless)(e.target.checked)} className="h-4 w-4 accent-royal-blue" />
              No end date
            </label>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="sched-remarks">Remarks (optional)</Label>
          <Input id="sched-remarks" maxLength={60} value={remarks} onChange={(e) => touch(setRemarks)(e.target.value)} placeholder="e.g. Rent" />
        </div>
        {comfort && newPayee && <Warning>{FIRST_PAYMENT_WARNING}</Warning>}
        {needsConfirm && amountPaise && <ConfirmTwice checked={confirmLarge} onChange={setConfirmLarge} amountPaise={amountPaise} />}
        <ErrorText>{error}</ErrorText>
        <Button type="submit" className="w-full" loading={busy} loadingText="Processing…" disabled={!ben || (needsConfirm && !confirmLarge)}>
          Continue
        </Button>
        <CallUsNote />
        {ben && parseRupeesToPaise(amount) ? (
          <p className="text-small text-body-secondary">
            {formatINR(parseRupeesToPaise(amount)!)} to {ben.nickname || ben.name}, starting {formatDate(startDate)}.
          </p>
        ) : null}
      </form>
    </Card>
  );
}
