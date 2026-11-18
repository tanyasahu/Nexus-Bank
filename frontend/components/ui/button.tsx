import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Design system v2 buttons (Refresh.dc.html §4): 600 weight, radius 12-14px,
// primary gets a soft coloured shadow, secondary a 1.5px #B6C0D4 outline,
// 4px focus ring. Minimum target 48px, 64px in comfort mode (--control-h).
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-button font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-royal-blue text-white shadow-primary hover:bg-royal-blue-ink",
        secondary: "bg-white text-deep-navy border-[1.5px] border-border-strong hover:bg-canvas",
        danger: "bg-error text-white hover:bg-[#A52422]",
        gold: "bg-gold text-deep-navy font-bold hover:bg-[#E89A1A]",
        ghost: "text-royal-blue-ink hover:text-module-accounts-ink hover:underline underline-offset-4 px-0",
      },
      size: {
        // min-height follows --control-h: 48px standard, 64px in comfort mode (ADR-0013).
        default: "min-h-[var(--button-h)] rounded-[var(--button-r)] h-auto py-2 px-6",
        sm: "min-h-10 h-auto py-1.5 px-4 text-small",
        ghost: "h-auto p-0",
      },
    },
    compoundVariants: [
      // v2: secondary buttons are the 48px / 12px-radius size.
      { variant: "secondary", size: "default", className: "min-h-control rounded-control px-5" },
    ],
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
  loadingText?: string;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading, loadingText, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size: variant === "ghost" ? "ghost" : size, className }))}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {loading ? loadingText ?? "Loading..." : children}
      </Comp>
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
