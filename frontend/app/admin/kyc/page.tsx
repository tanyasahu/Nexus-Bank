"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, type AdminQueueItem } from "@/lib/api";
import { AdminShell } from "@/components/shared/admin-shell";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * Admin KYC queue — layout matches the UI reference's "KYC & Compliance"
 * console (stat tiles + table with APPLICANT / AUTO-CHECKS / REASON IN
 * QUEUE / AGE columns). We only show stats we actually track (queue
 * count); SLA-breach and video-KYC-scheduled tiles from the visual
 * design aren't implemented in Module 01 and are intentionally omitted
 * rather than faked with placeholder numbers.
 */
export default function AdminKycQueuePage() {
  const [items, setItems] = useState<AdminQueueItem[] | null>(null);
  const [filter, setFilter] = useState<"all" | "additional-info">("all");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(null);
    setError(null);
    api.admin
      .queue(filter === "additional-info" ? "additional-info" : undefined)
      .then(setItems)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not load the queue."));
  }, [filter]);

  return (
    <AdminShell>
      <div className="mb-6">
        <h1 className="text-h1 text-deep-navy">KYC &amp; Compliance</h1>
        <p className="text-small text-slate-600 mt-1">
          Simulated auto-checks are advisory only — every decision below is a manual admin action
          (ADR-0007).
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatTile label="In queue" value={items?.length ?? "—"} />
        <StatTile
          label="Additional info requested"
          value={items?.filter((i) => i.status === "ADDITIONAL_INFO_REQUESTED").length ?? "—"}
        />
        <StatTile
          label="Avg. auto-checks passed"
          value={
            items && items.length > 0
              ? (
                  items.reduce((sum, i) => sum + (i.autoChecks?.passed ?? 0), 0) / items.length
                ).toFixed(1)
              : "—"
          }
        />
      </div>

      <div className="flex gap-2 mb-4">
        <FilterButton active={filter === "all"} onClick={() => setFilter("all")}>
          All pending
        </FilterButton>
        <FilterButton active={filter === "additional-info"} onClick={() => setFilter("additional-info")}>
          Additional info requested
        </FilterButton>
      </div>

      <Card>
        {error && <div className="p-6 text-small text-error">{error}</div>}
        {!error && items === null && <div className="p-6 text-small text-slate-600">Loading…</div>}
        {!error && items?.length === 0 && (
          <div className="p-6 text-small text-slate-600">Nothing in the queue.</div>
        )}
        {!error && items && items.length > 0 && (
          <table className="w-full text-small">
            <thead>
              <tr className="border-b border-border text-left text-slate-600">
                <th className="p-4 font-medium">Applicant</th>
                <th className="p-4 font-medium">Status</th>
                <th className="p-4 font-medium">Auto-checks</th>
                <th className="p-4 font-medium">Top reason</th>
                <th className="p-4 font-medium">Age</th>
                <th className="p-4" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-border last:border-0">
                  <td className="p-4">
                    <div className="font-medium text-ink-900">
                      {item.customer.firstName} {item.customer.lastName}
                    </div>
                    <div className="text-slate-600">{item.customer.email}</div>
                  </td>
                  <td className="p-4">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="p-4">
                    {item.autoChecks ? `${item.autoChecks.passed} of ${item.autoChecks.total} passed` : "—"}
                  </td>
                  <td className="p-4 text-slate-600">
                    {item.autoChecks?.failures[0]?.reason ?? "—"}
                  </td>
                  <td className="p-4 text-slate-600">{formatAge(item.createdAt)}</td>
                  <td className="p-4 text-right">
                    <Button asChild size="sm" variant="secondary">
                      <Link href={`/admin/kyc/${item.id}`}>Review</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </AdminShell>
  );
}

function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="text-small text-slate-600">{label}</div>
        <div className="text-h1 text-deep-navy mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={
        "px-4 h-9 rounded-control text-small font-medium border " +
        (active
          ? "bg-royal-blue text-white border-royal-blue"
          : "bg-white text-slate-600 border-border hover:bg-canvas")
      }
    >
      {children}
    </button>
  );
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    PENDING_REVIEW: "bg-[#EEF2FF] text-royal-blue",
    ADDITIONAL_INFO_REQUESTED: "bg-[#FEF4E2] text-warning",
    APPROVED: "bg-[#E3F6F3] text-teal-text",
    REJECTED: "bg-[#FDEDEA] text-error",
  };
  return (
    <span className={`inline-block px-2 py-1 rounded-badge text-small font-medium ${styles[status] ?? ""}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

function formatAge(createdAt: string): string {
  const ms = Date.now() - new Date(createdAt).getTime();
  const hours = Math.floor(ms / (1000 * 60 * 60));
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
