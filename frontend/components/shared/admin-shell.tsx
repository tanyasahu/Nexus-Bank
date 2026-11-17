"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getStoredAdminId, clearStoredAdminId } from "@/lib/api";

/**
 * Phase 1 admin "auth" is a simulated identity stub (see
 * lib/api.ts and backend common/guards/admin-role.guard.ts) — this shell
 * only checks that *some* admin id is stored locally, not that it's a
 * real authenticated session. Never treat this as a security boundary
 * (docs/architecture/pre-production-security-checklist.md §1).
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [adminId, setAdminId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const id = getStoredAdminId();
    setAdminId(id);
    if (!id) router.replace("/admin/login");
  }, [router]);

  if (adminId === undefined) return null;
  if (!adminId) return null;

  return (
    <div className="min-h-screen bg-canvas">
      <header className="bg-deep-navy text-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Link href="/admin/kyc" className="font-semibold">
              NEXUS BANK — Operations Console
            </Link>
            <nav className="text-small text-white/80">
              <Link href="/admin/kyc" className="hover:text-white">
                KYC &amp; Compliance
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-4 text-small text-white/80">
            <span>{adminId}</span>
            <button
              onClick={() => {
                clearStoredAdminId();
                router.push("/admin/login");
              }}
              className="hover:text-white underline underline-offset-4"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto p-6 md:p-10">{children}</main>
    </div>
  );
}
