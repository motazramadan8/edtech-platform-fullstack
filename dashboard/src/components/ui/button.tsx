import { cn } from "@/lib/utils";
import { type ButtonHTMLAttributes, forwardRef } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "outline" | "gold";
  size?: "sm" | "md" | "lg" | "icon";
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", loading, children, disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2270CC]/60 disabled:opacity-50 disabled:cursor-not-allowed font-[Alexandria]",
          variant === "primary" && [
            "bg-gradient-to-br from-[#1D5CA8] to-[#2270CC] text-white",
            "hover:from-[#2270CC] hover:to-[#3A8DE8] hover:-translate-y-px",
            "shadow-[0_4px_16px_rgba(29,92,168,0.4)] hover:shadow-[0_6px_24px_rgba(29,92,168,0.5)]",
          ],
          variant === "gold" && [
            "bg-gradient-to-br from-[#C9A227] to-[#E8BB38] text-[#070D1A]",
            "hover:from-[#E8BB38] hover:to-[#F5CC55] hover:-translate-y-px",
            "shadow-[0_4px_12px_rgba(201,162,39,0.35)]",
          ],
          variant === "secondary" && "bg-[#162540] text-[#E8EEF8] border border-[#2A4570] hover:bg-[#1C2E4A]",
          variant === "ghost" && "text-[#7A90B5] hover:text-[#E8EEF8] hover:bg-[#111F38]",
          variant === "danger" && "bg-red-600/15 text-red-400 border border-red-500/30 hover:bg-red-600/25",
          variant === "outline" && "border border-[#2A4570] text-[#7A90B5] hover:bg-[#111F38] hover:text-[#E8EEF8]",
          size === "sm" && "px-3 py-1.5 text-xs",
          size === "md" && "px-4 py-2.5 text-sm",
          size === "lg" && "px-6 py-3 text-base",
          size === "icon" && "w-8 h-8 p-0",
          className
        )}
        {...props}
      >
        {loading && (
          <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";
