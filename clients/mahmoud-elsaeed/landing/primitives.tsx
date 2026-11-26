import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { BOOK_HREF } from "./content";

export const M_FULL = "M0 72 L18 0 L38 0 L49.5 34 L78 0 L98 0 L80 72 L60 72 L70 32 L47.5 58 L39.5 58 L30 32 L20 72 Z";
export const M_LEG = "M0 72 L18 0 L38 0 L20 72 Z";

/** Slanted two-tone "M" mark. `tone="gold"` for dark backgrounds. */
export function MarkM({ className = "", tone = "red" }: { className?: string; tone?: "red" | "gold" }) {
  const [base, leg] = tone === "gold" ? ["#f5b52e", "#ffd36e"] : ["#8e0f1f", "#c8323f"];
  return (
    <svg viewBox="0 0 98 72" className={className} aria-hidden="true">
      <path d={M_FULL} fill={base} />
      <path d={M_LEG} fill={leg} />
    </svg>
  );
}

export function Wordmark({ tone = "red", className = "" }: { tone?: "red" | "gold"; className?: string }) {
  const text = tone === "gold" ? "text-white" : "text-[var(--me-ink)]";
  return (
    <Link to="/" aria-label="Mahmoud El-Saeed — home" className={`flex items-center gap-3 rounded-md ${className}`}>
      <MarkM tone={tone} className="h-9 w-auto sm:h-11" />
      <span className={`text-[1.05rem] font-semibold leading-[1.02] tracking-[-0.02em] sm:text-[1.3rem] ${text}`}>
        Mahmoud
        <br />
        El-Saeed
      </span>
    </Link>
  );
}

export function BookButton({ children = "Book a Free Trial Class", className = "" }: { children?: ReactNode; className?: string }) {
  return (
    <Link to={BOOK_HREF} data-magnetic className={`me-cta px-6 py-3.5 text-[0.98rem] sm:px-7 sm:py-4 sm:text-[1.05rem] ${className}`}>
      <span className="me-cta-label">{children}</span>
      <ArrowRight className="size-[1.1em]" strokeWidth={2.5} aria-hidden="true" />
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

export function Stars({ className = "" }: { className?: string }) {
  return (
    <div data-stars className={`flex gap-1 text-[var(--me-gold)] ${className}`} role="img" aria-label="Rated 5 out of 5">
      {Array.from({ length: 5 }).map((_, i) => (
        <svg key={i} viewBox="0 0 20 20" className="size-[1em]" fill="currentColor" aria-hidden="true">
          <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L10 14.8l-5.2 2.8 1-5.8L1.5 7.7l5.9-.8z" />
        </svg>
      ))}
    </div>
  );
}
