"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setStoredAdminId } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

/**
 * Phase 1 admin "login" is a simulated identity stub — there is no real
 * credential check (backend's AdminRoleGuard accepts any non-empty
 * x-admin-id). This screen exists only so admin actions have a name to
 * attribute in the audit log; it is explicitly not authentication (see
 * docs/architecture/pre-production-security-checklist.md §1).
 */
export default function AdminLoginPage() {
  const router = useRouter();
  const [adminId, setAdminId] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adminId.trim()) return;
    setStoredAdminId(adminId.trim());
    router.push("/admin/kyc");
  }

  return (
    <main className="min-h-screen bg-deep-navy flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-card border border-border shadow-e2 p-8 space-y-6">
        <div>
          <h1 className="text-h1 text-deep-navy">Operations Console</h1>
          <p className="text-small text-slate-600 mt-1">
            Sign in to review KYC submissions. Phase 1 sandbox — this is a simulated identity, not a
            real credential check.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="adminId">Your name</Label>
            <Input
              id="adminId"
              required
              placeholder="e.g. Neha Kulkarni"
              value={adminId}
              onChange={(e) => setAdminId(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full">
            Continue
          </Button>
        </form>
      </div>
    </main>
  );
}
