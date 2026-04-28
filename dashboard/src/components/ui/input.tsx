import { cn } from "@/lib/utils";
import { type InputHTMLAttributes, forwardRef } from "react";

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }
>(({ className, label, error, id, ...props }, ref) => {
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide">
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={id}
        className={cn(
          "w-full rounded-lg bg-[#111F38] border border-[#2A4570] px-3 py-2.5 text-sm text-[#E8EEF8] placeholder:text-[#445A7A]",
          "focus:outline-none focus:ring-2 focus:ring-[#1D5CA8]/60 focus:border-[#2270CC]",
          "transition-all duration-200",
          error && "border-red-500/60 focus:ring-red-500/30",
          className
        )}
        {...props}
      />
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
});
Input.displayName = "Input";
