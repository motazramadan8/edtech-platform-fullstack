/**
 * One money format for the whole staff dashboard (lib/money.ts): the client's currency, one word per language,
 * Latin digits in both. The fixture client is the test build's (vitest.config.ts @client); the expectations read
 * its brand, so they hold for any client.
 */
import { afterEach, describe, expect, it } from "vitest";
import { BRAND } from "@client/brand";
import i18n from "@/i18n";
import en from "@/i18n/locales/en.json";
import ar from "@/i18n/locales/ar.json";
import { currencyLabel, formatAmount, formatMoney, isolate } from "./money";

const { code, symbolAr } = BRAND.currency;

afterEach(async () => { await i18n.changeLanguage("en"); });

describe("formatMoney in English", () => {
  it("puts the currency code first, groups thousands, no decimals for a whole amount", () => {
    expect(formatMoney(0)).toBe(`${code} 0`);
    expect(formatMoney(450)).toBe(`${code} 450`);
    expect(formatMoney(1200)).toBe(`${code} 1,200`);
    expect(formatMoney(1234567)).toBe(`${code} 1,234,567`);
  });

  it("reads the backend's decimal strings, and shows two decimals only when there are piastres", () => {
    expect(formatMoney("250.00")).toBe(`${code} 250`);
    expect(formatMoney("1200.5")).toBe(`${code} 1,200.50`);
    expect(formatMoney(12.346)).toBe(`${code} 12.35`);
    expect(formatMoney(99.999)).toBe(`${code} 100`);
  });

  it("shows zero for a missing or unreadable amount", () => {
    expect(formatMoney(null)).toBe(`${code} 0`);
    expect(formatMoney(undefined)).toBe(`${code} 0`);
    expect(formatMoney("")).toBe(`${code} 0`);
    expect(formatMoney("abc")).toBe(`${code} 0`);
  });

  it("the currency word is the code", () => {
    expect(currencyLabel()).toBe(code);
  });
});

describe("formatMoney in Arabic", () => {
  it("puts the amount first and the client's Arabic symbol after it, with Latin digits", async () => {
    await i18n.changeLanguage("ar");
    expect(formatMoney(0)).toBe(`0 ${symbolAr}`);
    expect(formatMoney(1200)).toBe(`1,200 ${symbolAr}`);
    expect(formatMoney("1200.50")).toBe(`1,200.50 ${symbolAr}`);
    expect(formatMoney(15600)).toBe(`15,600 ${symbolAr}`);
    expect(currencyLabel()).toBe(symbolAr);
  });

  it("never shows Arabic-Indic digits or the currency code", async () => {
    await i18n.changeLanguage("ar");
    for (const v of [0, 7, 1200, "1234567.89"]) {
      const s = formatMoney(v);
      expect(s).not.toMatch(/[٠-٩۰-۹]/);
      expect(s).not.toContain(code);
    }
  });
});

describe("formatAmount", () => {
  it("is the amount formatMoney shows, without the currency", async () => {
    expect(formatAmount(15600)).toBe("15,600");
    expect(formatAmount("12.5")).toBe("12.50");
    await i18n.changeLanguage("ar");
    expect(formatAmount(15600)).toBe("15,600");
  });
});

/* ── one source for the currency word ───────────────────────────────────────────────────────────────── */
const CLIENT_BRANDS = import.meta.glob<{ BRAND: { currency: { code: string; symbolAr: string } } }>(
  "../../../clients/*/brand.ts", { eager: true });
const CURRENCY_WORDS = [...new Set(Object.values(CLIENT_BRANDS).flatMap((m) => [m.BRAND.currency.code, m.BRAND.currency.symbolAr]))];

const SOURCES = Object.entries(import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../test/**"], {
  query: "?raw", import: "default", eager: true,
}) as Record<string, string>).filter(([file]) => !/(^\.\/|\/lib\/)money\.ts$/.test(file)); // Vite keys this file "./money.ts"

function strings(o: unknown, path = ""): [string, string][] {
  if (typeof o === "string") return [[path, o]];
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}

describe("no money text outside lib/money.ts", () => {
  it("knows the currency words of every client, and reads the sources", () => {
    expect(SOURCES.length).toBeGreaterThan(50);
    expect(SOURCES.some(([file]) => file.endsWith("pages/orders/v2/OrdersV2.tsx"))).toBe(true);
    expect(CURRENCY_WORDS).toContain(code);
    expect(CURRENCY_WORDS).toContain(symbolAr);
  });

  it("no staff source writes a currency word or reads the brand's currency itself", () => {
    const found = SOURCES.flatMap(([file, src]) =>
      [...CURRENCY_WORDS, "BRAND.currency"].filter((w) => src.includes(w)).map((w) => `${file}: ${w}`));
    expect(found).toEqual([]);
  });

  it("no translation carries a currency word: amounts come in formatted, the label takes {{currency}}", () => {
    const found = [...strings(en).map(([k, v]) => ["en", k, v]), ...strings(ar).map(([k, v]) => ["ar", k, v])]
      .filter(([, , v]) => CURRENCY_WORDS.some((w) => v.includes(w))).map(([l, k, v]) => `${l} ${k}: ${v}`);
    expect(found).toEqual([]);
  });

  it("one money pattern per language: the amount and the currency", () => {
    expect(en.common.money).toBe("{{currency}} {{amount}}");
    expect(ar.common.money).toBe("{{amount}} {{currency}}");
    expect(en.common.priceLabel).toContain("{{currency}}");
    expect(ar.common.priceLabel).toContain("{{currency}}");
  });
});

describe("isolate", () => {
  it("wraps text in a first-strong isolate so an amount keeps its direction next to a Latin title", () => {
    expect(isolate("450")).toBe("⁨450⁩");
    expect(isolate("")).toBe("⁨⁩");
  });
});
