"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Onboarding primitives matching Onboarding.dc.html / Login.dc.html.
 *
 * Sizes are rem (not px) so comfort mode's 120% root (ADR-0013) scales
 * them. Colours use the shared tokens where one exists; the few design
 * values without a token yet are inlined here and listed in the hand-off:
 *   #CBD3E1 input border · #EEF2FF selected/info tint · #E7F6EF success tint
 *   #B5E3CF success border · #FDECEC/#F5C2C1/#FFF8F8/#A52422 error surfaces
 *   #FEF3E2/#F6D6A8 notice surface · #0E6B4C success text · #E3E8F2 track
 */

export const inputClass =
  "h-[2.875rem] w-full min-w-0 rounded-[12px] border border-[#CBD3E1] bg-white px-3 text-[0.9375rem] text-ink-900 placeholder:text-slate-400 focus:outline-none focus:border-royal-blue focus:shadow-focus disabled:bg-canvas";

export const primaryButtonClass =
  "inline-flex min-h-[3.5rem] items-center justify-center rounded-[14px] bg-royal-blue px-6 text-[1.0625rem] font-semibold text-white shadow-primary transition-colors hover:bg-royal-blue-ink disabled:cursor-not-allowed disabled:bg-[#E3E8F2] disabled:text-[#6B7488] disabled:shadow-none";

export const secondaryButtonClass =
  "inline-flex min-h-[3.5rem] items-center justify-center rounded-[14px] border border-[#CBD3E1] bg-white px-5 text-[1.0625rem] font-semibold text-ink-900 transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60";

export const linkClass = "font-semibold text-royal-blue-ink no-underline hover:text-[#1A3399] hover:underline";

export function Heading({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h1 className={cn("m-0 text-[1.5rem] font-semibold leading-[2rem] text-ink-900", className)}>{children}</h1>;
}

export function Lead({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("m-0 text-small text-slate-600", className)}>{children}</p>;
}

export function StepOverline({ step, of = 5 }: { step: number; of?: number }) {
  return (
    <span className="text-[0.75rem] font-semibold tracking-[0.02em] text-slate-600">
      STEP {step} OF {of}
    </span>
  );
}

type FieldProps = {
  id: string;
  label: string;
  error?: string | null;
  hint?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
};

/** Label + control + error/hint, 6px gap as in the design. */
export function Field({ id, label, error, hint, className, children }: FieldProps) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-[0.875rem] font-semibold text-ink-900">
        {label}
      </label>
      {children}
      {error ? (
        <span id={`${id}-error`} className="text-[0.8125rem] text-error">
          {error}
        </span>
      ) : (
        hint
      )}
    </div>
  );
}

export const TextInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }
>(({ className, invalid, ...props }, ref) => (
  <input
    ref={ref}
    aria-invalid={invalid || undefined}
    aria-describedby={invalid && props.id ? `${props.id}-error` : undefined}
    className={cn(inputClass, invalid && "border-[1.5px] border-error", className)}
    {...props}
  />
));
TextInput.displayName = "TextInput";

export function SelectInput({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(inputClass, "appearance-auto", className)} {...props}>
      {children}
    </select>
  );
}

/** Native checkbox with the design's 18px royal accent. */
export function CheckRow({
  id,
  checked,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 text-[0.875rem] leading-[1.375rem] text-ink-700">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-[1.125rem] w-[1.125rem] flex-none accent-royal-blue"
      />
      <label htmlFor={id}>{children}</label>
    </div>
  );
}

type Tone = "info" | "success" | "warning" | "error" | "neutral";
const TONE: Record<Tone, string> = {
  neutral: "bg-canvas text-ink-700",
  info: "bg-[#EEF2FF] border border-[#D5DDFC] text-ink-700",
  success: "bg-[#E7F6EF] border border-[#B5E3CF] text-ink-900",
  warning: "bg-[#FEF3E2] border border-[#F6D6A8] text-ink-900",
  error: "bg-[#FDECEC] border border-[#F5C2C1] text-[#8F1F1D]",
};

/** The design's 10px-radius inline notice row (icon + text). */
export function Notice({
  tone = "neutral",
  icon,
  children,
  role,
  className,
  testId,
}: {
  tone?: Tone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  role?: string;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      role={role}
      data-testid={testId}
      className={cn("flex gap-3 rounded-[10px] px-4 py-3.5 text-[0.875rem] leading-[1.375rem]", TONE[tone], className)}
    >
      {icon && <span className="mt-0.5 flex-none">{icon}</span>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/* ---- Icons (strokes copied from the design) ---- */

export function Icon({ d, color, size = 18, width = 2 }: { d: string; color: string; size?: number; width?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
export const ICON = {
  check: "M5 12l5 5 9-10",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  alert: "M12 8v5M12 16h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  mail: "M3 7l9 6 9-6M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
  phone: "M7 2h10v20H7zM11 18h2",
};

/** 44px rounded icon tile used on document rows and verify screens. */
export function IconTile({
  tone,
  d,
  size = "md",
}: {
  tone: "blue" | "green" | "red" | "amber";
  d: string;
  size?: "md" | "lg";
}) {
  const map = {
    blue: ["bg-[#EEF2FF]", "#315CF5"],
    green: ["bg-[#E7F6EF]", "#12805C"],
    red: ["bg-[#FDECEC]", "#C8312F"],
    amber: ["bg-[#FEF3E2]", "#B45309"],
  } as const;
  const [bg, stroke] = map[tone];
  return (
    <span
      className={cn(
        "flex flex-none items-center justify-center",
        bg,
        size === "lg" ? "h-[3.5rem] w-[3.5rem] rounded-[16px]" : "h-[2.75rem] w-[2.75rem] rounded-[10px]"
      )}
    >
      <Icon d={d} color={stroke} size={size === "lg" ? 26 : 20} />
    </span>
  );
}

/** NEXUS mark from the design header (navy tile, teal dot). */
export function NexusMark({ size = 32, inverted = false }: { size?: number; inverted?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true">
      <rect width="56" height="56" rx="14" fill={inverted ? "#FFFFFF" : "#101B35"} />
      <path
        d="M17 38V18l22 20V18"
        fill="none"
        stroke={inverted ? "#101B35" : "#FFFFFF"}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="39" cy="18" r="4" fill={inverted ? "#F5A524" : "#16B8A6"} />
    </svg>
  );
}

/** Two-column details grid (design "done" screen). */
export function DetailGrid({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-4 rounded-[12px] bg-canvas p-5 text-[0.875rem] sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[0.75rem] text-slate-600">{k}</dt>
          <dd className="m-0 mt-1 break-words font-semibold text-ink-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Large green check circle (design "Account created"). */
export function SuccessHero({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full bg-[#E7F6EF]">
        <Icon d={ICON.check} color="#12805C" size={34} width={2.5} />
      </div>
      <h1 className="m-0 text-[1.625rem] font-semibold leading-[2.125rem] text-ink-900">{title}</h1>
      {children && <p className="m-0 text-small text-slate-600">{children}</p>}
    </div>
  );
}
