import { currentLanguage, t, uiLocale } from "@/i18n";
import type { SpeakingPack } from "@/services/speakingApi";

/** Numbers and dates the boards show with Latin digits in both languages ("20,000", "14 Jan", "14 يناير"). */
export const fmt = (n: number) => n.toLocaleString("en-US");

export function renewalDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(`${uiLocale()}-u-nu-latn`, { day: "numeric", month: "short" }).format(d);
}

/** "$150" in English; "150 دولار" in Arabic (the currency named in words, as the board shows it). No price yet: null. */
export function priceText(pack: SpeakingPack): { big: string; sub: string; whole: string } | null {
  if (pack.price_usd === null || pack.price_usd === undefined) return null;
  const n = Number(pack.price_usd);
  if (!Number.isFinite(n)) return null;
  const amount = n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  if (currentLanguage() === "ar") {
    const word = t("aiSpeaking.currency.USD");
    return { big: amount, sub: word, whole: `${amount} ${word}` };
  }
  const big = `$${amount}`;
  return { big, sub: t("aiSpeaking.perPack"), whole: big };
}

/** Minutes from the service (may be null: not known yet). */
export const minutesText = (n: number | null | undefined) => (n === null || n === undefined ? "—" : fmt(n));
