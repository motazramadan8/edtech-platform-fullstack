import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { BRAND } from "@client/brand";
import { BOOK_HREF, CTA_LABEL, ICONMARK } from "./content";

/** Brand lock-up: the iconmark plus the Arabic name. `tone="light"` for dark backgrounds. */
export function Wordmark({ tone = "default", className = "" }: { tone?: "default" | "light"; className?: string }) {
  const text = tone === "light" ? "text-white" : "text-[var(--aw-ink)]";
  return (
    <Link to="/" aria-label={`${BRAND.legalName} — الرئيسية`} className={`flex items-center gap-3 rounded-md ${className}`}>
      <img src={ICONMARK} alt="" width={44} height={57} className="h-9 w-auto sm:h-11" draggable={false} />
      <span className={`aw-serif text-[1.25rem] leading-none sm:text-[1.55rem] ${text}`}>{BRAND.legalName}</span>
    </Link>
  );
}

export function BookButton({ children = CTA_LABEL, className = "", to = BOOK_HREF }: { children?: ReactNode; className?: string; to?: string }) {
  return (
    <Link to={to} data-magnetic className={`aw-cta px-6 py-3.5 text-[0.98rem] sm:px-7 sm:py-4 sm:text-[1.05rem] ${className}`}>
      <span>{children}</span>
      <ArrowLeft className="size-[1.1em]" strokeWidth={2.5} aria-hidden="true" />
    </Link>
  );
}

/** Rises into view on scroll (animated by initLandingFx; static when reduced motion is on). */
export function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div data-reveal className={className}>
      {children}
    </div>
  );
}
