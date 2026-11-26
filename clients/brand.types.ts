/**
 * White-label brand contract. Every client directory (clients/<slug>/brand.ts) must export
 * a `BRAND: BrandConfig`. Selected at build time with VITE_CLIENT=<slug> (default: captain-english).
 * NEVER put secrets here — this file is bundled into public JavaScript.
 */
export interface BrandConfig {
  slug: string;
  /** Latin brand name, split for the two-tone wordmark: "Captain" + "English". */
  name: { primary: string; accent: string };
  /** Legal / Arabic company name used in legal pages and footers. */
  legalName: string;
  /** English legal name (English UI); falls back to `legalName`. */
  legalNameEn?: string;
  contact: { phone: string; email: string; address: string; addressEn?: string; whatsapp?: string };
  social: { facebook?: string; instagram?: string; youtube?: string; tiktok?: string };
  supportUrl?: string;
  meta: { title: string; description: string; adminTitle: string; lang: string; dir: "rtl" | "ltr" };
  /** Paths served from each app's /public directory. */
  assets: { logo: string; logoDark: string; iconmark: string; favicon: string };
  /**
   * Design tokens. Keys map onto the Tailwind @theme variables in frontend/src/index.css
   * (--color-atlantic = brand primary, --color-astral = brand secondary, --color-gold = accent).
   * `theme` overrides any other student-app colour variable (defaults live in frontend/src/index.css).
   */
  colors: { primary: string; secondary: string; accent: string; cta: string; theme?: BrandTheme };
  /** `body` / `display` become --font-body / --font-display in the student app; keep an Arabic family in each. */
  fonts: { googleFontsHref?: string; body: string; display: string };
  currency: { code: string; symbolAr: string };
  features: {
    parentDashboard: boolean;
    cart: boolean;
    landingNewYearPromo: boolean;
    /** Deter logged-in students/parents from opening browser DevTools (production builds only). */
    blockDevtools?: boolean;
    /** Block students using ad blockers / download managers and blur content when unfocused (default on). */
    contentProtection?: boolean;
  };
  copy: {
    /** "The <team> will review your order…" */
    teamName: string;
    rightsYear: number;
  };
}

/** Tailwind palette colours (`bg-<name>`, `text-<name>`, …), written as `--color-<name>`. Same in light and dark. */
export type PaletteColor =
  | "chosen-blue" | "atlantic" | "astral" | "concrete-white" | "gold" | "gold-light"
  | "cover-1" | "cover-2" | "cover-3";

/** Student-app tokens that do not depend on light/dark, written as `--<name>`. */
export type SharedToken =
  | "btn-from" | "btn-via" | "btn-fg" | "btn-shadow" | "btn-hover-from" | "btn-hover-via" | "btn-hover-shadow"
  | "status-good" | "status-warn" | "status-bad";

/** Student-app tokens set per mode, written as `--<name>` (see :root and .dark in frontend/src/index.css). */
export type ModeToken =
  | "background" | "foreground" | "card" | "card-foreground" | "popover" | "popover-foreground"
  | "primary" | "primary-foreground" | "secondary" | "secondary-foreground" | "muted" | "muted-foreground"
  | "accent" | "accent-foreground" | "destructive" | "border" | "input" | "input-border" | "ring" | "maya"
  | "sidebar" | "grid-line"
  | "glass-bg" | "glass-border" | "glass-shadow" | "glass-hover-border" | "glass-hover-shadow"
  | "accent-text-edge" | "accent-text-mid" | "accent-text-peak"
  | "sidebar-accent-text-edge" | "sidebar-accent-text-mid" | "sidebar-accent-text-peak"
  | "btn-outline-border" | "btn-outline-fg" | "btn-outline-hover-border" | "btn-outline-hover-fg" | "btn-outline-hover-bg"
  /* light mode only (.gold-adaptive) */
  | "adaptive-text" | "adaptive-text-soft" | "adaptive-border" | "adaptive-border-soft" | "adaptive-bg-soft"
  | "adaptive-bg" | "adaptive-muted-text" | "adaptive-solid-bg" | "adaptive-solid-fg";

/** Any CSS colour / shadow value. Unset keys keep the default from frontend/src/index.css. */
export interface BrandTheme {
  palette?: Partial<Record<PaletteColor, string>>;
  shared?: Partial<Record<SharedToken, string>>;
  light?: Partial<Record<ModeToken, string>>;
  dark?: Partial<Record<ModeToken, string>>;
}

export function displayName(brand: BrandConfig): string {
  return `${brand.name.primary} ${brand.name.accent}`.trim();
}
