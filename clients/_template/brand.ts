import type { BrandConfig } from "../brand.types";

/** TEMPLATE — copy this folder to clients/<your-slug>/ and edit every value. */
export const BRAND: BrandConfig = {
  slug: "template",
  name: { primary: "Captain", accent: "English" },
  legalName: "كابتن إنجلش",
  contact: { phone: "+20 100 000 0000", email: "awaad@gmail.com", address: "القاهرة، جمهورية مصر العربية" },
  social: {},
  meta: {
    title: "Captain English - منصة تعليم اللغة الإنجليزية للثانوية العامة",
    description: "منصة Captain English لتعليم اللغة الإنجليزية لطلاب الثانوية العامة في مصر",
    adminTitle: "Captain English — Admin",
    lang: "ar",
    dir: "rtl",
  },
  // Placeholders in public/student/ (and public/dashboard/favicon.svg): replace the files, keep or change the paths.
  assets: { logo: "/logo.svg", logoDark: "/logo-dark.svg", iconmark: "/iconmark.svg", favicon: "/favicon.svg" },
  colors: { primary: "#194e6b", secondary: "#377ea3", accent: "#98b8d4", cta: "#c9922a" },
  fonts: {
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@300;400;500;600;700;900&family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap",
    body: '"Noto Sans Arabic", system-ui, -apple-system, sans-serif',
    display: '"Noto Naskh Arabic", "Noto Sans Arabic", serif',
  },
  currency: { code: "EGP", symbolAr: "جنيه" },
  copy: { teamName: "Captain English", rightsYear: 2026 },
};
