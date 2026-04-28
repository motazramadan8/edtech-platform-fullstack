import { cn } from "@/lib/utils";

interface BadgeProps {
  children: React.ReactNode;
  variant?: "default" | "success" | "warning" | "danger" | "outline" | "gold";
  className?: string;
}

export function Badge({ children, variant = "default", className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        variant === "default" && "bg-[#1D5CA8]/20 text-[#3A8DE8] border border-[#1D5CA8]/30",
        variant === "success" && "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25",
        variant === "warning" && "bg-amber-500/15 text-amber-400 border border-amber-500/25",
        variant === "danger" && "bg-red-500/15 text-red-400 border border-red-500/25",
        variant === "outline" && "border border-[#2A4570] text-[#7A90B5]",
        variant === "gold" && "bg-[#C9A227]/15 text-[#E8BB38] border border-[#C9A227]/30",
        className
      )}
    >
      {children}
    </span>
  );
}
