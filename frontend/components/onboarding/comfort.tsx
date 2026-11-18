"use client";

import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Comfort mode before sign-in (ADR-0013). Signed-in customers get it from
 * their saved preference via BankingProvider; on the public sign-in and
 * onboarding screens the A/A+ choice is kept in localStorage and applied
 * through the same html[data-comfort] switch.
 */
const KEY = "nexus_comfort";

export function useStoredComfort(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem(KEY) === "true";
    setOn(stored);
    if (stored) document.documentElement.dataset.comfort = "true";
  }, []);

  const set = useCallback((next: boolean) => {
    setOn(next);
    window.localStorage.setItem(KEY, String(next));
    document.documentElement.dataset.comfort = next ? "true" : "false";
  }, []);

  return [on, set];
}

/** The design's A / A+ segmented control. */
export function TextSizeToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const seg = (active: boolean) =>
    cn(
      "h-[2.5rem] min-w-[3rem] rounded-[9px] border-0 font-bold",
      active ? "bg-deep-navy text-white" : "bg-transparent text-deep-navy"
    );
  return (
    <div role="group" aria-label="Text size" className="flex rounded-[12px] border-[1.5px] border-border bg-white p-[3px]">
      <button type="button" aria-pressed={!on} onClick={() => onChange(false)} className={cn(seg(!on), "text-[0.9375rem]")}>
        A
      </button>
      <button type="button" aria-pressed={on} onClick={() => onChange(true)} className={cn(seg(on), "text-[1.25rem]")}>
        A+
      </button>
    </div>
  );
}
