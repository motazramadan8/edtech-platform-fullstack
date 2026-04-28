import { cn } from "@/lib/utils";
import { forwardRef, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { label?: string; error?: string }
>(({ className, label, error, id, children, ...props }, ref) => (
  <div className="flex flex-col gap-1.5">
    {label && (
      <label htmlFor={id} className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide">
        {label}
      </label>
    )}
    <div className="relative">
      <select
        ref={ref}
        id={id}
        className={cn(
          "w-full rounded-lg bg-[#111F38] border border-[#2A4570] px-3 py-2.5 pr-9 text-sm text-[#E8EEF8]",
          "focus:outline-none focus:ring-2 focus:ring-[#1D5CA8]/60 focus:border-[#2270CC]",
          "transition-all duration-200 appearance-none cursor-pointer",
          "disabled:opacity-50 disabled:cursor-not-allowed",
          error && "border-red-500/60 focus:ring-red-500/30",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#445A7A]" />
    </div>
    {error && <p className="text-xs text-red-400">{error}</p>}
  </div>
));
Select.displayName = "Select";
