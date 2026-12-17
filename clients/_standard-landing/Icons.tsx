import type { ReactNode } from "react";
import type { IconName } from "./types";

/** The template's fixed icon set (landing.json names one per chip / feature). Stroke icons in currentColor. */
const PATHS: Record<IconName, ReactNode> = {
  play: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M10 8.2v7.6l6-3.8z" fill="currentColor" />
    </>
  ),
  bolt: <path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z" />,
  chart: (
    <>
      <path d="M4 20v-5M9 20v-8M14 20v-6M19 20V9" />
      <path d="M4 11l5-4 4 2 6-6M15 3h4v4" />
    </>
  ),
  target: (
    <>
      <circle cx="11" cy="13" r="8" />
      <circle cx="11" cy="13" r="4.5" />
      <circle cx="11" cy="13" r="1.2" fill="currentColor" />
      <path d="M12 12 20 4M16 4h4v4" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3 3 8l9 5 9-5z" />
      <path d="m3 12.5 9 5 9-5" />
      <path d="m3 17 9 5 9-5" />
    </>
  ),
  steps: <path d="M3 20h5v-5h5v-5h5V5h3" />,
  book: (
    <>
      <path d="M4 5c3-1.5 6-1.5 8 .5 2-2 5-2 8-.5v14c-3-1.5-6-1.5-8 .5-2-2-5-2-8-.5z" />
      <path d="M12 5.5V19.5" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="m8 12.3 2.7 2.7L16 9.5" />
    </>
  ),
};

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
