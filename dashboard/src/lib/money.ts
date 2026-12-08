/**
 * Every money amount in the staff dashboard goes through formatMoney: one currency word per language, one number
 * format.
 *
 * Currency: the client's, as the student app shows it (frontend/src/lib/format.ts `currencyLabel`): the brand's
 * `currency` setting (clients/<slug>/brand.ts) — its Arabic symbol in Arabic (e.g. "ج.م"), its code in English
 * (e.g. "EGP"). Never a client's value hard-coded here.
 *
 * Digits: Latin in both languages, the rule of the redesigned staff UI (owner's decision): the UI language's
 * formats with the Latin numbering system. Order: "1,200 ج.م" in Arabic, "EGP 1,200" in English (common.money).
 */
import { BRAND } from "@client/brand";
import { currentLanguage, t, uiLocale } from "@/i18n";

export function currencyLabel(): string {
  return currentLanguage() === "ar" ? BRAND.currency.symbolAr : BRAND.currency.code;
}

/** The UI language's locale with Latin digits ("ar-EG-u-nu-latn", "en-GB-u-nu-latn"). */
export function latinLocale(): string {
  return `${uiLocale()}-u-nu-latn`;
}

/**
 * The amount alone, as formatMoney shows it: grouped thousands, Latin digits, no decimals for a whole amount and
 * two for one with piastres ("1,200", "12.50"). The backend sends prices as decimal strings ("250.00").
 */
export function formatAmount(amount: string | number | null | undefined): string {
  const n = Number(amount ?? 0);
  const value = Number.isFinite(n) ? n : 0;
  const digits = Math.round(value * 100) % 100 === 0 ? 0 : 2;
  return value.toLocaleString(latinLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** An amount in the client's currency: "1,200 ج.م" in Arabic, "EGP 1,200" in English. */
export function formatMoney(amount: string | number | null | undefined): string {
  return t("common.money", { amount: formatAmount(amount), currency: currencyLabel() });
}

/** Wraps text in a Unicode first-strong isolate (FSI … PDI) so it keeps its own direction inside mixed text: e.g. an
 *  Arabic amount after a Latin course title in a plain <option>, where no element can carry dir="auto". */
export function isolate(text: string): string {
  return `\u2068${text}\u2069`;
}
