/**
 * White-label brand contract. Every client directory (clients/<slug>/brand.ts) must export
 * a `BRAND: BrandConfig`. Selected at build time with VITE_CLIENT=<slug>.
 * NEVER put secrets here — this file is bundled into public JavaScript.
 */
export interface BrandConfig {
  /** Latin brand name, split for the two-tone wordmark. */
  name: { primary: string; accent: string };
  /** Legal / Arabic company name used in legal pages and footers. */
  legalName: string;
  /** English legal name (English UI); falls back to `legalName`. */
  legalNameEn?: string;
  /** WhatsApp accepts an optional leading + and 8–20 digits or spaces. */
  contact: { phone: string; email: string; address: string; addressEn?: string; whatsapp?: string };
  /** Optional HTTPS profile links shown on legal pages and client landing pages. */
  social: { facebook?: string; instagram?: string; youtube?: string; tiktok?: string };
  /** HTTPS support link. The student sidebar falls back to WhatsApp when omitted. */
  supportUrl?: string;
  meta: {
    title: string; description: string; adminTitle: string; lang: string; dir: "rtl" | "ltr";
    /** The staff dashboard's language until a staff member chooses one in that browser. Unset: English. */
    staffLang?: "ar" | "en";
  };
  /** Paths served from each app's /public directory. */
  assets: { logoDark: string; iconmark: string; favicon: string };
  /**
   * Design tokens. Keys map onto the Tailwind @theme variables in frontend/src/index.css
   * (--color-atlantic = brand primary, --color-astral = brand secondary, --color-gold = accent).
   * `theme` overrides any other student-app colour variable (defaults live in frontend/src/index.css).
   */
  colors: { primary: string; secondary: string; accent: string; surfaces?: BrandSurfaces; theme?: BrandTheme };
  /** `body` / `display` become --font-body / --font-display in the student app; keep an Arabic family in each. googleFontsHref loads the optional Google Fonts stylesheet in the student app (the staff dashboard keeps its own fonts). */
  fonts: { googleFontsHref?: string; body: string; display: string };
  /** Money shows symbolAr in Arabic and code otherwise: student prices and the v2 staff home (dashboard lib/money.ts). The v1 staff order pages still use code. */
  currency: { code: string; symbolAr: string };
  /* Feature switches are NOT build-time brand data: they are runtime flags of each server
     (backend/core/flags.py, read with useFlag(); docs/FEATURE_FLAGS.md). */
  /**
   * Values filled into the legal pages (/terms, /privacy, /return-policy). The texts themselves are the core's
   * generic ones (frontend/src/legal/templates/) unless the client ships its own in clients/<slug>/legal/
   * (docs/WHITE_LABEL_CONFIGURATION.md, "Legal pages").
   */
  legal: {
    /** Whose laws govern the terms, as it reads after "the laws of" (Arabic UI). */
    jurisdiction: string;
    /** English UI; falls back to `jurisdiction`. */
    jurisdictionEn?: string;
    /** Date the current texts took effect, "YYYY-MM" (shown as "Last updated: <month year>"). */
    effectiveDate: string;
  };
  copy: {
    /** "The <team> will review your order…" */
    teamName: string;
    rightsYear: number;
  };
}

/**
 * Light-mode backgrounds of the redesigned screens (student and staff), hex only. Unset = derived from the primary,
 * as in styles/tokens.css. Dark mode never reads them. The build stops when text would fall under 4.5:1 on one.
 */
export interface BrandSurfaces {
  /** The page behind the cards (--ui-surface-page). */
  page?: string;
  /** The soft fill of selected and hovered items (--ui-tint-primary). */
  soft?: string;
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
