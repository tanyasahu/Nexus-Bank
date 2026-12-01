"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ApiError, api, clearStoredAdminId, getStoredAdminId } from "@/lib/api";
import { adminApi } from "@/lib/admin-api";
import type { AdminMe, NavCounts } from "@/lib/admin-types";

interface AdminCtx {
  admin: AdminMe;
  can: (...perms: string[]) => boolean;
  navCounts: NavCounts | null;
  refreshCounts: () => void;
  signOut: () => void;
}

const Ctx = createContext<AdminCtx | null>(null);

export function useAdmin(): AdminCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAdmin must be used inside AdminProvider");
  return v;
}

export type AdminState = { status: "loading" } | { status: "error"; message: string } | { status: "ready" };

/** Loads GET /admin/me, exposes permissions, polls nav-counts every 60 s and on navigation. */
export function AdminProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [admin, setAdmin] = useState<AdminMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [navCounts, setNavCounts] = useState<NavCounts | null>(null);
  const alive = useRef(true);

  const signOut = useCallback(() => {
    // Ends the keycloak-mode admin session cookies (Real identity TD §7); failure is ignored.
    void api.adminAuth
      .logout()
      .catch(() => undefined)
      .finally(() => {
        clearStoredAdminId();
        router.replace("/admin/login");
      });
  }, [router]);

  const load = useCallback(() => {
    if (!getStoredAdminId()) {
      router.replace("/admin/login");
      return;
    }
    setError(null);
    adminApi
      .me()
      .then((me) => alive.current && setAdmin(me))
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          clearStoredAdminId();
          router.replace("/admin/login");
          return;
        }
        setError("We couldn't load this. Try again.");
      });
  }, [router]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const refreshCounts = useCallback(() => {
    adminApi
      .navCounts()
      .then((c) => alive.current && setNavCounts(c))
      .catch((e) => {
        if (e instanceof ApiError && e.code === "ADMIN_UNKNOWN") signOut();
      });
  }, [signOut]);

  useEffect(() => {
    if (!admin) return;
    refreshCounts();
    const t = setInterval(refreshCounts, 60_000);
    return () => clearInterval(t);
    // refresh on navigation too
  }, [admin, pathname, refreshCounts]);

  const value = useMemo<AdminCtx | null>(
    () =>
      admin
        ? { admin, can: (...p: string[]) => p.some((x) => admin.permissions.includes(x)), navCounts, refreshCounts, signOut }
        : null,
    [admin, navCounts, refreshCounts, signOut],
  );

  if (error) {
    return (
      <div role="alert" className="p-10 text-[13px] text-admin-ink">
        {error}{" "}
        <button type="button" onClick={load} className="font-semibold text-admin-blue underline">
          Retry
        </button>
      </div>
    );
  }
  if (!value) return <div className="p-10 text-[13px] text-admin-muted" aria-busy="true">Loading…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
