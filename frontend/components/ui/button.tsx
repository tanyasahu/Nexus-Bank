import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-control text-body font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-royal-blue text-white hover:bg-[#2748d4]",
        secondary: "bg-white text-deep-navy border border-border hover:bg-canvas",
        danger: "bg-error text-white hover:bg-[#a8241f]",
        ghost: "text-royal-blue hover:underline underline-offset-4 px-0",
      },
      size: {
        default: "h-11 px-5",
        sm: "h-9 px-4 text-small",
        ghost: "h-auto p-0",
      },
    },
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
