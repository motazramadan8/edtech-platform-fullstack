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
   */
  colors: { primary: string; secondary: string; accent: string; cta: string };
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

export function displayName(brand: BrandConfig): string {
  return `${brand.name.primary} ${brand.name.accent}`.trim();
}
