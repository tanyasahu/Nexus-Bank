"use client";

import { usePathname } from "next/navigation";
import { AdminProvider } from "@/components/admin/provider";
import { AdminShell } from "@/components/shared/admin-shell";

/** /admin/login is outside the console shell; everything else gets the provider + shell. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/admin/login") return <>{children}</>;
  return (
    <AdminProvider>
      <AdminShell>{children}</AdminShell>
    </AdminProvider>
  );
}
