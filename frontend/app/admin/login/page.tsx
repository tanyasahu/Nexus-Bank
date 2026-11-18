"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { API_URL, setStoredAdminId } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

interface AdminMe {
  id: string;
  name: string;
  role: { code: string; name: string };
  permissions: string[];
}

/**
 * Phase 1 admin sign-in (ADR-0026): name-based, no password. That's
 * deliberate inside the sandbox; see
 * docs/architecture/pre-production-security-checklist.md §1. The name must
 * match a seeded admin. GET /admin/me resolves it to an identity with a role
 * and permissions, and we store the canonical id it returns.
 */
export default function AdminLoginPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noAccess, setNoAccess] = useState<AdminMe | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    setNoAccess(null);
    try {
      const res = await fetch(`${API_URL}/admin/me`, { headers: { "x-admin-id": name.trim() } });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.message ?? "We don’t recognise that name. Use one of the sandbox admin names.");
        return;
      }
      const me = (await res.json()) as AdminMe;
      setStoredAdminId(me.id);
      if (me.permissions.includes("kyc.review")) {
        router.push("/admin/kyc");
      } else {
        // Screens for other roles arrive with the admin console (Module 06).
        setNoAccess(me);
      }
    } catch {
      setError("Couldn’t reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-deep-navy flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-card border border-border shadow-e2 p-8 space-y-6">
        <div>
          <h1 className="text-h1 text-deep-navy">Operations Console</h1>
          <p className="text-small text-slate-600 mt-1">
            Phase 1 sandbox: sign in with a sandbox admin name. This is a simulated identity, not a real
            credential check.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="adminId">Your name</Label>
            <Input
              id="adminId"
              required
              placeholder="e.g. Neha Kulkarni"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-describedby={error ? "admin-login-error" : undefined}
            />
          </div>
          {error && (
            <p id="admin-login-error" role="alert" className="text-small text-error">
              {error}
            </p>
          )}
          {noAccess && (
            <p role="status" className="text-small text-ink-700">
              Signed in as {noAccess.name} ({noAccess.role.name}). There are no screens for your role yet.
            </p>
          )}
          <Button type="submit" className="w-full" loading={busy} loadingText="Checking…">
            Continue
          </Button>
        </form>
      </div>
    </main>
  );
}
