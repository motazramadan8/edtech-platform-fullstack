import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { displayName, type BrandConfig } from "../brand.types";
import type { LandingContent } from "./types";
import { uiText, type UiText } from "./ui";

interface Ctx {
  content: LandingContent;
  brand: BrandConfig;
  effects: boolean;
  ui: UiText;
  rtl: boolean;
  /** The brand's name as the page reads it: the Arabic legal name in Arabic, the Latin name otherwise. */
  label: string;
}
const LandingCtx = createContext<Ctx | null>(null);
export const LandingProvider = LandingCtx.Provider;

export function makeCtx(content: LandingContent, brand: BrandConfig, effects: boolean): Ctx {
  const rtl = brand.meta.dir === "rtl";
  return { content, brand, effects, ui: uiText(brand.meta.lang), rtl, label: brand.meta.lang === "ar" ? brand.legalName : displayName(brand) };
}

export function useLanding(): Ctx {
  const ctx = useContext(LandingCtx);
  if (!ctx) throw new Error("StandardLanding parts render inside StandardLanding");
  return ctx;
}

/** A route (/register) is a router link; a section (#learn) is an in-page anchor. */
export function ActionLink({ to, className, children, ...rest }: { to: string; className?: string; children: ReactNode } & Record<string, unknown>) {
  if (to.startsWith("#")) return <a href={to} className={className} {...rest}>{children}</a>;
  return <Link to={to} className={className} {...rest}>{children}</Link>;
}

/** Brand lock-up: the icon mark plus the name. `light` for dark backgrounds. */
export function Wordmark({ light = false, className = "", name }: { light?: boolean; className?: string; name?: string }) {
  const { brand, label, ui } = useLanding();
  const wordmark = name ?? label;
  return (
    <Link to="/" aria-label={`${wordmark} — ${ui.home}`} className={`flex items-center gap-3 rounded-md ${className}`}>
      <img src={brand.assets.iconmark || undefined} alt="" className="h-9 w-auto max-w-[3.5rem] shrink-0 object-contain sm:h-11" draggable={false} />
      <span dir="auto" className={`sl-display whitespace-nowrap text-[1.15rem] leading-none sm:text-[1.45rem] ${light ? "text-white" : "text-[var(--sl-ink)]"}`}>{wordmark}</span>
    </Link>
  );
}

export function CtaButton({ className = "", action }: { className?: string; action?: { text: string; href: string } }) {
  const { content, rtl } = useLanding();
  const Arrow = rtl ? ArrowLeft : ArrowRight;
  return (
    <ActionLink to={action?.href ?? content.cta.href} data-magnetic className={`sl-cta px-6 py-3.5 text-[0.98rem] sm:px-7 sm:py-4 sm:text-[1.05rem] ${className}`}>
      <span>{action?.text ?? content.cta.label}</span>
      <Arrow className="size-[1.1em] shrink-0" strokeWidth={2.5} aria-hidden="true" />
    </ActionLink>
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
  const { ui } = useLanding();
  return (
    <div data-stars dir="ltr" className={`flex gap-1 text-[var(--sl-accent)] ${className}`} role="img" aria-label={ui.rated}>
      {Array.from({ length: 5 }).map((_, i) => (
        <svg key={i} viewBox="0 0 20 20" className="size-[1em]" fill="currentColor" aria-hidden="true">
          <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L10 14.8l-5.2 2.8 1-5.8L1.5 7.7l5.9-.8z" />
        </svg>
      ))}
    </div>
  );
}

const MIME: Record<string, string> = { webp: "image/webp", avif: "image/avif", png: "image/png", jpg: "image/jpeg" };

/** The hero photo: `src` (webp, avif ...) with an optional fallback for browsers that cannot show it. */
export function Portrait({ className = "", eager = false, ...rest }: { className?: string; eager?: boolean } & Record<string, unknown>) {
  const { portrait } = useLanding().content.hero;
  const img = (
    <img
      src={portrait.fallback ?? portrait.src}
      alt={portrait.alt}
      loading={eager ? undefined : "lazy"}
      {...(eager ? { fetchPriority: "high" as const } : {})}
      className={className}
      draggable={false}
      {...rest}
    />
  );
  if (!portrait.fallback) return img;
  return (
    <picture>
      <source srcSet={portrait.src} type={MIME[portrait.src.split(".").pop() ?? ""]} />
      {img}
    </picture>
  );
}
