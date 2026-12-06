/**
 * Small presentational pieces for the redesigned course builder only (docs/design/redesign.md §3.2). Colours
 * come only from the redesign tokens (bg-ui-*, text-ui-*); they resolve inside StaffSurface. Kept local to this
 * screen on purpose: the shared staff kit is a separate PR.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { btnClass, type Tone } from "./styles";

export function Btn({ tone, size, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: "md" | "sm" | "icon" }) {
  return <button type="button" {...rest} className={cn(btnClass(tone, size), className)} />;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2 text-[13px] font-semibold text-ui-ink-soft">
      {label}
      {children}
      {(error || hint) && <span className={cn("text-xs font-normal", error ? "text-ui-bad" : "text-ui-ink-muted")}>{error ?? hint}</span>}
    </label>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-2xl border border-ui-line bg-ui-card", className)}>{children}</section>;
}

export function CardTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-line px-5 py-4">
      <h2 className="m-0 font-ui-display text-base font-semibold text-ui-ink">{children}</h2>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

type ChipTone = "neutral" | "primary" | "accent" | "good" | "warn" | "bad";
const CHIPS: Record<ChipTone, string> = {
  neutral: "border border-ui-line-strong text-ui-ink-soft",
  primary: "bg-ui-tint-primary text-ui-primary-ink",
  accent: "bg-ui-tint-accent text-ui-accent-ink",
  good: "bg-ui-good-bg text-ui-good",
  warn: "bg-ui-warn-bg text-ui-warn",
  bad: "bg-ui-bad-bg text-ui-bad",
};

export function Chip({ tone = "neutral", dot, children }: { tone?: ChipTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-0.5 text-xs font-semibold", CHIPS[tone])}>
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Alert({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role="alert" className="rounded-xl bg-ui-bad-bg px-4 py-2.5 text-sm text-ui-bad">{message}</div>;
}

export function Status({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="status" className="m-0 text-[13px] text-ui-good">{children}</p>;
}

export function Muted({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("m-0 text-[13px] text-ui-ink-muted", className)}>{children}</p>;
}
