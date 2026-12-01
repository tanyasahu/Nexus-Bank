"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAdmin } from "@/components/admin/provider";
import { NoScreens, visibleGroups } from "@/components/shared/admin-shell";

/** /admin redirects to the first visible item, or shows the "no screens" page. */
export default function AdminIndex() {
  const { can } = useAdmin();
  const router = useRouter();
  const first = visibleGroups(can)[0]?.items[0];
  useEffect(() => {
    if (first) router.replace(first.href);
  }, [first, router]);
  return first ? null : <NoScreens />;
}
