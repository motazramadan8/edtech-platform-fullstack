import type { BrandConfig } from "../brand.types";

/** Mahmoud El-Saeed — English teacher. Burgundy + gold on warm cream. */
export const BRAND: BrandConfig = {
  slug: "mahmoud-elsaeed",
  name: { primary: "Mahmoud", accent: "El-Saeed" },
  legalName: "محمود السعيد",
  // TODO(client): replace with Mahmoud El-Saeed's real contact details before launch.
  contact: { phone: "+20 100 000 0000", email: "contact@example.com", address: "القاهرة، جمهورية مصر العربية" },
  social: {},
  meta: {
    title: "Mahmoud El-Saeed — English Teacher | Learn. Practice. Succeed.",
    description:
      "Learn English with Mahmoud El-Saeed: grammar mastery, speaking confidence and exam success. Book a free trial class.",
    adminTitle: "Mahmoud El-Saeed — Admin",
    lang: "ar",
    dir: "rtl",
  },
  assets: {
    logo: "/clients/mahmoud-elsaeed/iconmark.svg",
    logoDark: "/clients/mahmoud-elsaeed/badge.svg",
    iconmark: "/clients/mahmoud-elsaeed/iconmark.svg",
    favicon: "/clients/mahmoud-elsaeed/favicon.svg",
  },
  /*
   * Every value comes from the landing (landing/landing.css --me-* tokens, Hero.tsx, Navbar.tsx,
   * Footer.tsx). Shades the landing does not have are written as color-mix() of two landing colours.
   *   burgundy #7a0c1c · burgundy-deep #4f0711 · burgundy-bright #a3162b · red #c8323f
   *   gold #f5b52e · gold-deep #e09a12 · gold-hover #ffc23d (Navbar) · cream #f8f1ea · cream-2 #f3e7dc
   *   ink #15182a · body #4a4d5c · footer #2c030a (Footer.tsx) · hero stops #6a0716 / #7d0a1a (Hero.tsx)
   */
  colors: {
    primary: "#7a0c1c",
    secondary: "#a3162b",
    accent: "#f5b52e",
    cta: "#f5b52e",
    theme: {
      palette: {
        "chosen-blue": "#2c030a", // deep brand surface = landing footer
        atlantic: "#7a0c1c",
        astral: "#a3162b",
        "concrete-white": "#f8f1ea",
        gold: "#f5b52e",
        "gold-light": "#ffc23d",
        "cover-1": "#6a0716",
        "cover-2": "#7d0a1a",
        "cover-3": "#4f0711",
      },
      shared: {
        "btn-from": "#e09a12", "btn-via": "#f5b52e", "btn-fg": "#15182a", // landing CTA: gold with ink text
        "btn-shadow": "0 4px 20px rgba(245, 181, 46, 0.2)",
        "btn-hover-from": "#f5b52e", "btn-hover-via": "#ffc23d",
        "btn-hover-shadow": "0 8px 32px rgba(245, 181, 46, 0.55)",
        "status-good": "#22c55e", "status-warn": "#e09a12", "status-bad": "#c8323f",
      },
      light: {
        background: "#f8f1ea", foreground: "#15182a",
        card: "color-mix(in srgb, #ffffff 60%, #f8f1ea)", "card-foreground": "#15182a",
        popover: "color-mix(in srgb, #ffffff 60%, #f8f1ea)", "popover-foreground": "#15182a",
        primary: "#e09a12", "primary-foreground": "#15182a",
        secondary: "#f3e7dc", "secondary-foreground": "#7a0c1c",
        muted: "#f3e7dc", "muted-foreground": "#4a4d5c",
        accent: "color-mix(in srgb, #7a0c1c 8%, #f8f1ea)", "accent-foreground": "#7a0c1c",
        destructive: "#c8323f", border: "rgba(122, 12, 28, 0.14)",
        input: "#f3e7dc", "input-border": "rgba(79, 7, 17, 0.25)", ring: "#a3162b", maya: "#7a0c1c",
        sidebar: "#4f0711",
        "grid-line": "rgba(122, 12, 28, 0.05)",
        "glass-bg": "color-mix(in srgb, color-mix(in srgb, #ffffff 60%, #f8f1ea) 92%, transparent)",
        "glass-border": "rgba(122, 12, 28, 0.14)",
        "glass-shadow": "0 4px 32px rgba(79, 7, 17, 0.08)",
        "glass-hover-border": "rgba(245, 181, 46, 0.55)",
        "glass-hover-shadow": "0 8px 40px rgba(79, 7, 17, 0.12)",
        "accent-text-edge": "#4f0711", "accent-text-mid": "#7a0c1c", "accent-text-peak": "#a3162b",
        // the sidebar stays a dark burgundy surface in light mode: gold accent there, as in dark mode
        "sidebar-accent-text-edge": "#e09a12", "sidebar-accent-text-mid": "#f5b52e", "sidebar-accent-text-peak": "#ffc23d",
        "btn-outline-border": "rgba(122, 12, 28, 0.4)", "btn-outline-fg": "#7a0c1c",
        "btn-outline-hover-border": "rgba(245, 181, 46, 0.55)", "btn-outline-hover-fg": "#e09a12",
        "btn-outline-hover-bg": "rgba(245, 181, 46, 0.14)",
        "adaptive-text": "#7a0c1c", "adaptive-text-soft": "#a3162b", "adaptive-border": "#a3162b",
        "adaptive-border-soft": "rgba(122, 12, 28, 0.35)", "adaptive-bg-soft": "rgba(122, 12, 28, 0.05)",
        "adaptive-bg": "rgba(122, 12, 28, 0.08)", "adaptive-muted-text": "#4a4d5c",
        "adaptive-solid-bg": "#7a0c1c", "adaptive-solid-fg": "#f8f1ea",
      },
      dark: {
        // Deep burgundy / ink, like the landing footer. Never navy.
        background: "#2c030a", foreground: "#f8f1ea",
        card: "color-mix(in srgb, #4f0711 45%, #2c030a)", "card-foreground": "#f8f1ea",
        popover: "color-mix(in srgb, #4f0711 45%, #2c030a)", "popover-foreground": "#f8f1ea",
        primary: "#f5b52e", "primary-foreground": "#2c030a",
        secondary: "#4f0711", "secondary-foreground": "#f8f1ea",
        muted: "color-mix(in srgb, #4f0711 45%, #2c030a)", "muted-foreground": "rgba(248, 241, 234, 0.78)",
        accent: "#7a0c1c", "accent-foreground": "#f8f1ea",
        destructive: "#c8323f", border: "#6a0716",
        input: "color-mix(in srgb, #15182a 50%, #2c030a)", "input-border": "rgba(245, 181, 46, 0.18)",
        ring: "#f5b52e", maya: "#f3e7dc",
        sidebar: "color-mix(in srgb, #2c030a 70%, #15182a)",
        "grid-line": "rgba(248, 241, 234, 0.03)",
        "glass-bg": "rgba(79, 7, 17, 0.45)", "glass-border": "rgba(245, 181, 46, 0.14)", "glass-shadow": "none",
        "glass-hover-border": "rgba(245, 181, 46, 0.55)", "glass-hover-shadow": "none",
        "accent-text-edge": "#e09a12", "accent-text-mid": "#f5b52e", "accent-text-peak": "#ffc23d",
        "btn-outline-border": "rgba(245, 181, 46, 0.55)", "btn-outline-fg": "#f5b52e",
        "btn-outline-hover-border": "#ffc23d", "btn-outline-hover-fg": "#ffc23d",
        "btn-outline-hover-bg": "rgba(245, 181, 46, 0.14)",
      },
    },
  },
  fonts: {
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@300;400;500;600;700;900&family=Noto+Naskh+Arabic:wght@400;500;600;700" +
      "&family=Inter:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,500;8..60,600;8..60,700&family=Silkscreen:wght@400;700&display=swap",
    // Latin glyphs in the landing's fonts; Arabic glyphs fall through to the Noto Arabic families.
    body: '"Inter", "Noto Sans Arabic", system-ui, -apple-system, sans-serif',
    display: '"Source Serif 4", "Noto Naskh Arabic", "Noto Sans Arabic", serif',
  },
  currency: { code: "EGP", symbolAr: "جنيه" },
  features: { parentDashboard: true, cart: true, landingNewYearPromo: false },
  copy: { teamName: "Mahmoud El-Saeed", rightsYear: 2026 },
};
