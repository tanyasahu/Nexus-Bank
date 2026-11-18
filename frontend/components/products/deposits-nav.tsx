"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatINR } from "@/lib/money";
import { products, type DepositSummary, type DepositsList } from "@/lib/products-api";
import { PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";
import { RouteTabs, maskNumber } from "./ui";

export type DepositsTab = "list" | "new" | "details" | "withdraw";

/**
 * Deposits header ("3 fixed · 1 recurring · ₹13,77,500 invested · ₹1,04,860
 * interest earned") and the design's tabs: My deposits / Create deposit /
 * Deposit details / Premature withdrawal.
 */
export function DepositsHeader({ tab, depositId, list }: { tab: DepositsTab; depositId?: string; list?: DepositsList | null }) {
  const [own, setOwn] = useState<DepositsList | null>(null);
  useEffect(() => {
    if (list !== undefined) return;
    products.deposits.list().then(setOwn).catch(() => setOwn(null));
  }, [list]);
  const data = list ?? own;
  const id = depositId ?? data?.items.find((d) => d.status === "ACTIVE")?.id ?? data?.items[0]?.id ?? null;
  const s = data?.summary;
  const hint = "You have no deposits yet";

  return (
    <>
      <PageHeader
        title="Deposits"
        subtitle={
          s
            ? `${s.fixedCount} fixed · ${s.recurringCount} recurring · ${formatINR(s.principalInvestedPaise, { whole: true })} invested · ${formatINR(s.interestEarnedPaise, { whole: true })} interest earned`
            : undefined
        }
        actions={
          <Button asChild>
            <Link href="/deposits/new">Open a deposit</Link>
          </Button>
        }
      />
      <RouteTabs
        label="Deposits sections"
        tabs={[
          { label: "My deposits", href: "/deposits", active: tab === "list" },
          { label: "Create deposit", href: "/deposits/new", active: tab === "new" },
          { label: "Deposit details", href: id ? `/deposits/${id}` : null, active: tab === "details", hint },
          { label: "Premature withdrawal", href: id ? `/deposits/${id}/withdraw` : null, active: tab === "withdraw", hint },
        ]}
      />
    </>
  );
}

export const PAYOUT_LABEL = { CUMULATIVE: "Cumulative", QUARTERLY: "Quarterly payout" } as const;

export function depositSubline(d: Pick<DepositSummary, "product" | "depositNumber" | "payout" | "instalmentPaise">, masked = true) {
  const n = masked ? maskNumber(d.depositNumber) : d.depositNumber;
  if (d.product === "RECURRING") return `RD ${n} · ${d.instalmentPaise !== null ? formatINR(d.instalmentPaise, { whole: true }) : "—"}/month`;
  return `${n} · ${PAYOUT_LABEL[d.payout]}`;
}

export function progressText(p: DepositSummary["progress"]) {
  return `${p.done} of ${p.total} ${p.unit}`;
}

