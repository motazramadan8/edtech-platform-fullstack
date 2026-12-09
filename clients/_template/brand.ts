import type { BrandConfig } from "../brand.types";

/** TEMPLATE — copy this folder to clients/<your-slug>/ and edit every value. */
export const BRAND: BrandConfig = {
  // Every value below is a placeholder: no real names, numbers or addresses.
  name: { primary: "Your", accent: "Brand" },
  legalName: "اسم الجهة",
  legalNameEn: "Your Brand Ltd.",
  contact: { phone: "+00 000 000 0000", email: "hello@example.com", address: "العنوان، المدينة", addressEn: "Street, City" },
  social: {},
  meta: {
    title: "Your Brand — منصة تعليمية",
    description: "Your Brand: منصة تعليمية أونلاين",
    adminTitle: "Your Brand — Admin",
    lang: "ar",
    dir: "rtl",
  },
  // Placeholders in public/student/ (and public/dashboard/favicon.svg): replace the files, keep or change the paths.
  assets: { logoDark: "/logo-dark.svg", iconmark: "/iconmark.svg", favicon: "/favicon.svg" },
  colors: { primary: "#194e6b", secondary: "#377ea3", accent: "#98b8d4" },
  fonts: {
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@300;400;500;600;700;900&family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap",
    body: '"Noto Sans Arabic", system-ui, -apple-system, sans-serif',
    display: '"Noto Naskh Arabic", "Noto Sans Arabic", serif',
  },
  currency: { code: "EGP", symbolAr: "جنيه" },
  // Placeholder: the platform's default market (Egyptian phones, EGP). Change it if the client is elsewhere.
  legal: { jurisdiction: "جمهورية مصر العربية", jurisdictionEn: "the Arab Republic of Egypt", effectiveDate: "2026-07" },
  copy: { teamName: "Your Brand", rightsYear: 2026 },
};
