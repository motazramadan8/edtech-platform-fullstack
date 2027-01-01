/**
 * English / Arabic for the staff dashboard.
 *
 * A browser where nobody has chosen yet opens in the client's own default (brand.meta.staffLang; unset: English). Switching language stores the choice and reloads the page, so
 * plain `t()` calls are safe everywhere — in components and in module-level tables alike —
 * and <html dir> flips the whole layout (RTL for Arabic). Import this module first in main.tsx.
 */
import i18n from "i18next";
import { BRAND } from "@client/brand";
import ar from "./locales/ar.json";
import en from "./locales/en.json";

export type Language = "en" | "ar";
const STORAGE_KEY = "dashboard_lang";

export function initialLanguage(byDefault: Language = BRAND.meta.staffLang ?? "en"): Language {
  try {
    const chosen = localStorage.getItem(STORAGE_KEY);
    return chosen === null ? byDefault : chosen === "ar" ? "ar" : "en";
  } catch {
    return byDefault;
  }
}

i18n.init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: initialLanguage(),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  initAsync: false,
});

document.documentElement.lang = i18n.language;
document.documentElement.dir = i18n.language === "ar" ? "rtl" : "ltr";

export const t = i18n.t.bind(i18n);

export function currentLanguage(): Language {
  return i18n.language === "ar" ? "ar" : "en";
}

/** Locale for dates and numbers. */
export function uiLocale(): string {
  return currentLanguage() === "ar" ? "ar-EG" : "en-GB";
}

export function switchLanguage() {
  try {
    localStorage.setItem(STORAGE_KEY, currentLanguage() === "ar" ? "en" : "ar");
  } catch { /* storage unavailable */ }
  window.location.reload();
}

export default i18n;
