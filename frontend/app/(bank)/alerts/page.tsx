"use client";

import { notificationTitle } from "@/lib/restriction";
import { useCallback, useEffect, useState } from "react";
import { banking, type Notification } from "@/lib/banking-api";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useBanking } from "@/components/shell/banking-context";
import { PageHeader } from "@/components/banking/ui";
import { Button } from "@/components/ui/button";

export default function AlertsPage() {
  const { refresh } = useBanking();
  const [data, setData] = useState<{ items: Notification[]; unread: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    banking.notifications().then(setData).catch((e) => setError(e instanceof ApiError ? e.message : "Could not load alerts."));
  }, []);
  useEffect(load, [load]);

  const readAll = async () => {
    setBusy(true);
    setError(null);
    try {
      await banking.readAllNotifications();
      await refresh();
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not mark alerts as read.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Alerts"
        subtitle={data ? (data.unread ? `${data.unread} unread` : "All caught up") : undefined}
        actions={data && data.unread > 0 && <Button variant="secondary" onClick={readAll} loading={busy} loadingText="Marking…">Mark all as read</Button>}
      />
      {error && <div className="space-y-2"><p role="alert" className="text-small text-error">{error}</p>{!data && <Button variant="secondary" size="sm" onClick={load}>Try again</Button>}</div>}
      {!data && !error && <p role="status" className="text-small text-body-secondary">Loading alerts…</p>}
      {data && data.items.length === 0 && <p className="text-small text-body-secondary rounded-card border border-border bg-white p-6 text-center">You have no alerts.</p>}
      {data && data.items.length > 0 && (
        <ul className="rounded-card border border-border bg-white shadow-e1 divide-y divide-border">
          {data.items.map((n) => (
            <li key={n.id} className={cn("p-4 flex gap-3", !n.read && "bg-module-accounts-bg/40")}>
              <span aria-hidden className={cn("mt-2 h-2.5 w-2.5 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-royal-blue")} />
              <div className="min-w-0 flex-1">
                <p className={cn("text-body text-ink-900", !n.read && "font-semibold")}>
                  {!n.read && <span className="sr-only">Unread: </span>}
                  {notificationTitle(n.kind, n.title)}
                </p>
                <p className="text-small text-ink-700 mt-0.5">{n.body}</p>
                <p className="text-small text-body-secondary mt-1">{formatDate(n.createdAt, true)}</p>
              </div>
              {!n.read && <span className="self-start rounded-badge bg-royal-blue/10 px-2 py-0.5 text-small font-medium text-royal-blue">New</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
