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
  colors: { primary: "#7a0c1c", secondary: "#a3162b", accent: "#f5b52e", cta: "#f5b52e" },
  fonts: {
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@300;400;500;600;700;900&family=Noto+Naskh+Arabic:wght@400;500;600;700" +
      "&family=Inter:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,500;8..60,600;8..60,700&family=Silkscreen:wght@400;700&display=swap",
    body: '"Noto Sans Arabic", system-ui, sans-serif',
    display: '"Noto Naskh Arabic", "Noto Sans Arabic", serif',
  },
  currency: { code: "EGP", symbolAr: "جنيه" },
  features: { parentDashboard: true, cart: true, landingNewYearPromo: false },
  copy: { teamName: "Mahmoud El-Saeed", rightsYear: 2026 },
};
