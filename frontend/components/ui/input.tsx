import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, ...props }, ref) => {
    return (
      <input
        ref={ref}
        className={cn(
          "flex h-control w-full rounded-control border-[1.5px] bg-white px-3.5 text-body text-ink-900 placeholder:text-[#5A6478]",
          "focus:outline-none focus:shadow-focus focus:border-royal-blue",
          "disabled:cursor-not-allowed disabled:opacity-50",
          error ? "border-error" : "border-input-border",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
