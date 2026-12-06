/**
 * Class names of the staff kit (docs/design/redesign.md §2.2, §3.2, plan PR 15). Colours only through the redesign
 * tokens (bg-ui-*, text-ui-*), which resolve inside a `.staff-v2` surface (StaffSurface, the v2 shell). Moved here
 * unchanged from the redesigned course builder (pages/courses/v2/styles.ts), which re-exports them.
 */
import { cn } from "@/lib/utils";

export type Tone = "primary" | "quiet" | "danger" | "accent" | "tint";

const TONES: Record<Tone, string> = {
  primary: "bg-ui-primary text-ui-on-primary hover:opacity-90",
  quiet: "border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:bg-ui-sunken",
  danger: "border border-ui-line-strong bg-ui-card text-ui-bad hover:bg-ui-bad-bg",
  accent: "bg-ui-tint-accent text-ui-accent-ink hover:opacity-90",
  tint: "border border-ui-primary-ink/40 bg-ui-tint-primary text-ui-primary-ink hover:border-ui-primary-ink",
};

export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink";

export function btnClass(tone: Tone = "quiet", size: "md" | "sm" | "icon" = "md") {
  return cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl font-medium no-underline transition",
    "disabled:cursor-not-allowed disabled:opacity-50",
    size === "md" && "h-10 px-4 text-sm",
    size === "sm" && "h-8 px-3 text-[13px]",
    size === "icon" && "h-9 w-9 text-sm",
    TONES[tone],
    FOCUS,
  );
}

export const INPUT = cn(
  "h-10 w-full rounded-xl border border-ui-line-strong bg-ui-card px-3 text-sm font-normal text-ui-ink",
  "placeholder:text-ui-ink-muted disabled:opacity-60 aria-[invalid=true]:border-ui-bad",
  FOCUS,
);
