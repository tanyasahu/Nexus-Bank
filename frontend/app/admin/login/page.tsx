"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { API_URL, ApiError, api, getAuthConfig, setStoredAdminId } from "@/lib/api";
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
 *
 * Keycloak mode (Real identity TD §7, §9): username + password via
 * POST /admin/auth/login; the backend sets the admin session cookies and
 * returns the /admin/me body, whose id we still store for display code.
 */
export default function AdminLoginPage() {
  const router = useRouter();
  const [provider, setProvider] = useState<"sandbox" | "keycloak" | null>(null);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    let alive = true;
    getAuthConfig().then((c) => alive && setProvider(c.identityProvider));
    return () => {
      alive = false;
    };
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/me`, { credentials: "include", headers: { "x-admin-id": name.trim() } });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.message ?? "We don’t recognise that name. Use one of the sandbox admin names.");
        return;
      }
      const me = (await res.json()) as AdminMe;
      setStoredAdminId(me.id);
      // /admin routes by permission: first visible screen, or the "no screens" page.
      router.push("/admin");
    } catch {
      setError("Couldn’t reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleKeycloakSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      const me = await api.adminAuth.login(username.trim(), password);
      setStoredAdminId(me.id);
      router.push("/admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-deep-navy flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-card border border-border shadow-e2 p-8 space-y-6">
        <div>
          <h1 className="text-h1 text-deep-navy">Operations Console</h1>
          {provider === "sandbox" && (
            <p className="text-small text-slate-600 mt-1">
              Phase 1 sandbox: sign in with a sandbox admin name. This is a simulated identity, not a real
              credential check.
            </p>
          )}
        </div>

        {provider === null && <p className="text-small text-slate-600">Loading…</p>}

        {provider === "keycloak" && (
          <form onSubmit={handleKeycloakSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="adminUsername">Username</Label>
              <Input
                id="adminUsername"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-describedby={error ? "admin-login-error" : undefined}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="adminPassword">Password</Label>
              <Input
                id="adminPassword"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-describedby={error ? "admin-login-error" : undefined}
              />
            </div>
            {error && (
              <p id="admin-login-error" role="alert" className="text-small text-error">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" loading={busy} loadingText="Signing in…">
              Sign in
            </Button>
          </form>
        )}

        {provider === "sandbox" && (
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
            <Button type="submit" className="w-full" loading={busy} loadingText="Checking…">
              Continue
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
