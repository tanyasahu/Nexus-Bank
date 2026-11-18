"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Six single-digit boxes (56×64, design). Typing advances, Backspace goes
 * back, and pasting or filling a whole code into any box spreads it across
 * the boxes. The group is labelled for screen readers; each box is "Digit n".
 */
export function OtpBoxes({
  value,
  onChange,
  invalid,
  label = "One-time password",
  length = 6,
}: {
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  label?: string;
  length?: number;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  function setFrom(index: number, raw: string) {
    const clean = raw.replace(/\D/g, "");
    if (clean.length > 1) {
      const next = (value.slice(0, index) + clean).slice(0, length);
      onChange(next);
      refs.current[Math.min(next.length, length - 1)]?.focus();
      return;
    }
    const arr = digits.slice();
    arr[index] = clean;
    onChange(arr.join("").slice(0, length));
    if (clean && index < length - 1) refs.current[index + 1]?.focus();
  }

  return (
    <div role="group" aria-label={label} className="flex w-full gap-2">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          value={d}
          onChange={(e) => setFrom(i, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
          }}
          onPaste={(e) => {
            e.preventDefault();
            setFrom(i, e.clipboardData.getData("text"));
          }}
          className={cn(
            "h-[4rem] w-[3.5rem] min-w-0 flex-[0_1_3.5rem] rounded-[14px] bg-white text-center text-[1.5rem] font-semibold text-ink-900 focus:outline-none focus:border-royal-blue focus:shadow-focus",
            invalid ? "border-[1.5px] border-error" : "border-[1.5px] border-[#CBD3E1]"
          )}
        />
      ))}
    </div>
  );
}
