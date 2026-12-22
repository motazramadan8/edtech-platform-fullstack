import { currentLanguage, t, uiLocale } from "@/i18n";
import type { SpeakingPack } from "@/services/speakingApi";

/** Numbers and dates the boards show with Latin digits in both languages ("20,000", "14 Jan", "14 يناير"). */
export const fmt = (n: number) => n.toLocaleString("en-US");

export function renewalDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(`${uiLocale()}-u-nu-latn`, { day: "numeric", month: "short" }).format(d);
}

/** "$150" in English; "150 دولار" in Arabic (the currency named in words, as the board shows it). */
export function priceText(pack: SpeakingPack): { big: string; sub: string; whole: string } {
  const n = Number(pack.price);
  const amount = Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : pack.price;
  if (currentLanguage() === "ar") {
    const word = t(`aiSpeaking.currency.${pack.currency}`, { defaultValue: pack.currency });
    return { big: amount, sub: word, whole: `${amount} ${word}` };
  }
  let big = `${amount} ${pack.currency}`;
  try { big = new Intl.NumberFormat("en-US", { style: "currency", currency: pack.currency, maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n); } catch { /* unknown code: as written */ }
  return { big, sub: t("aiSpeaking.perPack"), whole: big };
}
