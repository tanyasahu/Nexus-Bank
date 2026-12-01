"use client";

import { SUPPORT_PHONE } from "@/lib/restriction";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, api } from "@/lib/api";
import { banking, type Overview } from "@/lib/banking-api";

interface BankingContextValue {
  overview: Overview;
  refresh: () => Promise<void>;
  comfort: boolean;
  setComfort: (on: boolean) => Promise<void>;
  hideAmounts: boolean;
  setHideAmounts: (hide: boolean) => void;
}

const BankingContext = createContext<BankingContextValue | null>(null);

export function useBanking() {
  const ctx = useContext(BankingContext);
  if (!ctx) throw new Error("useBanking must be used inside <BankingProvider>");
  return ctx;
}

function applyComfort(on: boolean) {
  document.documentElement.dataset.comfort = on ? "true" : "false";
}

/**
 * Loads the customer's overview once for the whole banking area. Access is
 * decided by the backend (ADR-0003): 403 for a signed-in but not-activated
 * customer sends them to onboarding; no session sends them to sign in.
 */
export function BankingProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const [hideAmounts, setHideAmounts] = useState(false);

  const load = useCallback(async () => {
    try {
      const o = await banking.overview();
      setOverview(o);
      applyComfort(o.customer.comfortMode);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.code === "ACCOUNT_CLOSED") {
        setClosed(true);
        return;
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        // Signed in but not activated → onboarding; otherwise → sign in.
        const signedIn = await api.kyc.status().then(() => true).catch(() => false);
        router.replace(signedIn ? "/onboarding/status" : "/login");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Could not load your accounts.");
    }
  }, [router]);

  useEffect(() => {
    void load();
    try {
      setHideAmounts(window.localStorage.getItem("nexus_hide_amounts") === "1");
    } catch {
      // storage unavailable — default to showing amounts
    }
  }, [load]);

  // Keep the bell count live: poll every ~30s while the tab is visible, and on returning to it.
  const loaded = overview !== null;
  useEffect(() => {
    if (!loaded) return;
    const poll = () => {
      if (document.visibilityState !== "visible") return;
      banking
        .notifications()
        .then(({ unread }) => setOverview((o) => (o && o.unreadAlerts !== unread ? { ...o, unreadAlerts: unread } : o)))
        .catch(() => undefined);
    };
    const t = setInterval(poll, 30_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loaded]);

  const setComfort = useCallback(async (on: boolean) => {
    applyComfort(on);
    const prefs = await banking.setPreferences({ comfortMode: on, comfortPrompted: true });
    setOverview((o) => (o ? { ...o, customer: { ...o.customer, ...prefs } } : o));
  }, []);

  const updateHide = useCallback((hide: boolean) => {
    setHideAmounts(hide);
    try {
      window.localStorage.setItem("nexus_hide_amounts", hide ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  if (closed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div role="alert" className="max-w-md text-center space-y-3">
          <h1 className="text-h2 text-ink-900">This account is closed.</h1>
          <p className="text-body text-ink-700">
            Please call us on <a className="font-semibold text-royal-blue underline" href={`tel:${SUPPORT_PHONE.replace(/s/g, "")}`}>{SUPPORT_PHONE}</a>.
          </p>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <p className="text-body text-error">{error}</p>
          <button className="text-royal-blue underline" onClick={() => { setError(null); void load(); }}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!overview) {
    return (
      <div className="min-h-screen flex items-center justify-center" role="status">
        <p className="text-small text-slate-600">Loading your accounts…</p>
      </div>
    );
  }

  return (
    <BankingContext.Provider
      value={{ overview, refresh: load, comfort: overview.customer.comfortMode, setComfort, hideAmounts, setHideAmounts: updateHide }}
    >
      {children}
    </BankingContext.Provider>
  );
}
