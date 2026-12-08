/**
 * The client's currency, as the student app shows it (frontend/src/lib/format.ts `currencyLabel`): the brand's
 * `currency` setting (clients/<slug>/brand.ts) — its Arabic symbol in Arabic (e.g. "ج.م"), its code in English
 * (e.g. "EGP"). Never a client's value hard-coded here.
 */
import { BRAND } from "@client/brand";
import { currentLanguage } from "@/i18n";

export function currencyLabel(): string {
  return currentLanguage() === "ar" ? BRAND.currency.symbolAr : BRAND.currency.code;
}
