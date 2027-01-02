import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { displayName, type BrandConfig } from "../brand.types";
import { uiText, type UiText } from "../_standard-landing/ui";
import { withShades, type FullColours } from "./colours";
import type { EditorialContent, Mark } from "./types";

interface Ctx {
  content: EditorialContent;
  brand: BrandConfig;
  colours: FullColours;
  effects: boolean;
  /** The fixed words every landing template shares (log in, legal links, button names). */
  ui: UiText & { signUp: string; whatsapp: string };
  rtl: boolean;
  /** The brand's name as the page reads it: the legal name in Arabic, the Latin name otherwise. */
  label: string;
  /** The same name as the wordmark stacks it. */
  nameLines: string[];
}
const EditorialCtx = createContext<Ctx | null>(null);
export const EditorialProvider = EditorialCtx.Provider;

export function makeCtx(content: EditorialContent, brand: BrandConfig, effects: boolean): Ctx {
  const rtl = content.lang === "ar";
  return {
    content,
    brand,
    effects,
    rtl,
    colours: withShades(content.colours),
    ui: { ...uiText(content.lang), signUp: rtl ? "إنشاء حساب" : "Sign up", whatsapp: rtl ? "واتساب" : "WhatsApp" },
    label: rtl ? brand.legalName : displayName(brand),
    nameLines: rtl ? [brand.legalName] : [brand.name.primary, brand.name.accent].filter(Boolean),
  };
}

export function useEditorial(): Ctx {
  const ctx = useContext(EditorialCtx);
  if (!ctx) throw new Error("EditorialLanding parts render inside EditorialLanding");
  return ctx;
}

/** 01, 02, 03 ... */
export const pillarNumber = (index: number) => String(index + 1).padStart(2, "0");

/** Texts on separate lines. */
export function Lines({ of }: { of: string[] }) {
  return of.map((line, i) => (i === 0 ? line : [<br key={i} />, line]));
}

/** Two-tone letter mark. `tone="dark"` on dark backgrounds. */
function MarkShape({ mark, className = "", tone = "light" }: { mark: Mark; className?: string; tone?: "light" | "dark" }) {
  const { colours } = useEditorial();
  const [base, facet] = tone === "dark" ? [colours.accent, colours.accentLight] : [colours.mark, colours.highlight];
  return (
    <svg viewBox={`0 0 ${mark.width} ${mark.height}`} className={className} aria-hidden="true">
      <path d={mark.base} fill={base} />
      {mark.facet && <path d={mark.facet} fill={facet} />}
    </svg>
  );
}

/** The mark and the name. Without a mark in the content, the brand's icon stands in its place. */
export function Wordmark({ tone = "light", className = "" }: { tone?: "light" | "dark"; className?: string }) {
  const { content, brand, ui, label, nameLines } = useEditorial();
  const text = tone === "dark" ? "text-white" : "text-[var(--ed-ink)]";
  return (
    <Link to="/" aria-label={`${label} — ${ui.home}`} className={`flex items-center gap-3 rounded-md ${className}`}>
      {content.mark
        ? <MarkShape mark={content.mark} tone={tone} className="h-9 w-auto sm:h-11" />
        : brand.assets.iconmark && <img src={brand.assets.iconmark} alt="" className="h-9 w-auto sm:h-11" draggable={false} />}
      <span className={`text-[1.05rem] font-semibold leading-[1.02] tracking-[-0.02em] sm:text-[1.3rem] ${text}`}>
        <Lines of={nameLines} />
      </span>
    </Link>
  );
}

export function BookButton({ className = "" }: { className?: string }) {
  const { content, rtl } = useEditorial();
  const Arrow = rtl ? ArrowLeft : ArrowRight;
  return (
    <Link to={content.cta.href} data-magnetic className={`ed-cta px-6 py-3.5 text-[0.98rem] sm:px-7 sm:py-4 sm:text-[1.05rem] ${className}`}>
      <span className="ed-cta-label">{content.cta.label}</span>
      <Arrow className="size-[1.1em]" strokeWidth={2.5} aria-hidden="true" />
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
  const { ui } = useEditorial();
  return (
    <div data-stars className={`flex gap-1 text-[var(--ed-accent)] ${className}`} role="img" aria-label={ui.rated}>
      {Array.from({ length: 5 }).map((_, i) => (
        <svg key={i} viewBox="0 0 20 20" className="size-[1em]" fill="currentColor" aria-hidden="true">
          <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L10 14.8l-5.2 2.8 1-5.8L1.5 7.7l5.9-.8z" />
        </svg>
      ))}
    </div>
  );
}
