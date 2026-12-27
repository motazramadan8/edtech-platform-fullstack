/**
 * Derived brand colours for the redesigned screens (docs/design/redesign.md §1.3). Pure functions, no imports:
 * used by platform builds, the onboarding preview and the screenshot script (scripts/ui-shots).
 *
 * A client supplies two colours, primary and accent. CSS cannot measure contrast, so these helpers compute:
 *   on-primary / on-accent   text on a filled colour: white or near-black, whichever reaches 4.5:1 (black if neither)
 *   primary-ink / accent-ink the colour used AS TEXT on a light card (darkened until 4.5:1)
 *   *-ink-dark               the same on a dark card (lightened until 4.5:1)
 */

export const LIGHT_CARD = "#ffffff";
/** Keep equal to --ui-dark-card in frontend/src/styles/tokens.css (tokens.contrast.test.ts checks it). */
export const DARK_CARD = "#283247";
export const NEAR_BLACK = "#0f172a";
export const WHITE = "#ffffff";
export const TEXT_MIN = 4.5;

type RGB = [number, number, number];

export function parseHex(hex: string): RGB {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`brand colour must be #rgb or #rrggbb, got ${JSON.stringify(hex)}`);
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

/**
 * Build-time check of a client colour (brand.colors.primary / secondary / accent): only #rgb or #rrggbb, because
 * contrast is computed from it. Anything else (rgb(), hsl(), a name, a CSS variable) stops the build here.
 */
export function assertBrandHex(field: string, value: unknown): void {
  if (typeof value !== "string" || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim())) {
    throw new Error(
      `brand.colors.${field} must be a hex colour, #rgb or #rrggbb (e.g. "#194e6b"), got ${JSON.stringify(value)}. ` +
        "The redesigned screens compute text contrast from it when the app is built.",
    );
  }
}

export function toHex([r, g, b]: RGB): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
}

/** WCAG 2.x relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `amount` (0..1) of `toward` mixed into `base`, in sRGB like CSS color-mix(in srgb, …). */
export function mix(base: string, toward: string, amount: number): string {
  const a = parseHex(base);
  const b = parseHex(toward);
  return toHex(a.map((v, i) => v + (b[i] - v) * amount) as RGB);
}

/** White or near-black text on `fill`, whichever contrasts more (one always reaches 4.5:1). */
export function onColor(fill: string): string {
  const best = contrast(WHITE, fill) >= contrast(NEAR_BLACK, fill) ? WHITE : NEAR_BLACK;
  // Pure black is the last resort: with it, the better of black or white always reaches 4.58:1.
  return contrast(best, fill) >= TEXT_MIN ? best : "#000000";
}

/**
 * `color` used as text on every background in `on`: unchanged if it already reaches 4.5:1 on all of them,
 * otherwise mixed toward `toward` (black for light cards, white for dark ones) in 5 % steps until it does.
 */
export function ink(color: string, on: string[], toward: string): { value: string; adjusted: boolean } {
  for (let step = 0; step <= 20; step++) {
    const value = step === 0 ? toHex(parseHex(color)) : mix(color, toward, step * 0.05);
    if (on.every((bg) => contrast(value, bg) >= TEXT_MIN)) return { value, adjusted: step > 0 };
  }
  return { value: toward === WHITE ? WHITE : NEAR_BLACK, adjusted: true };
}

export interface DerivedColors {
  primary: string;
  accent: string;
  onPrimary: string;
  onAccent: string;
  primaryInk: string;
  accentInk: string;
  primaryInkDark: string;
  accentInkDark: string;
  /** Human-readable notes for every colour that had to be adjusted (printed as build warnings). */
  adjusted: string[];
}

/** Tints the ink must also be readable on: the same mixes tokens.css uses (§1.2). */
function tints(color: string, card: string, pct: number): string {
  return mix(card, color, pct);
}

export function deriveColors(primary: string, accent: string): DerivedColors {
  const p = toHex(parseHex(primary));
  const a = toHex(parseHex(accent));
  const pi = ink(p, [LIGHT_CARD, tints(p, LIGHT_CARD, 0.1)], "#000000");
  const ai = ink(a, [LIGHT_CARD, tints(a, LIGHT_CARD, 0.22)], "#000000");
  const pid = ink(p, [DARK_CARD, tints(p, DARK_CARD, 0.18)], WHITE);
  const aid = ink(a, [DARK_CARD, tints(a, DARK_CARD, 0.28)], WHITE);
  const adjusted = [
    pi.adjusted && `primary ${p} is too light to read as text on a light card: text uses ${pi.value}`,
    ai.adjusted && `accent ${a} is too light to read as text on a light card: text uses ${ai.value}`,
    pid.adjusted && `primary ${p} is too dark to read as text on a dark card: text uses ${pid.value}`,
    aid.adjusted && `accent ${a} is too dark to read as text on a dark card: text uses ${aid.value}`,
  ].filter((x): x is string => typeof x === "string");
  return {
    primary: p, accent: a,
    onPrimary: onColor(p), onAccent: onColor(a),
    primaryInk: pi.value, accentInk: ai.value, primaryInkDark: pid.value, accentInkDark: aid.value,
    adjusted,
  };
}

/** The text colours of light mode. Keep equal to --ui-ink, --ui-ink-soft and --ui-ink-muted in styles/tokens.css
 * (tokens.contrast.test.ts checks it). */
export const LIGHT_INKS = ["#0f172a", "#475569", "#5b6a7e"];

/** The optional brand.colors.surfaces as CSS variables: only the ones that are set, so a brand without them builds
 * the same bytes as before. A colour that text cannot be read on stops the build. */
export function brandSurfaceVars(surfaces: { page?: string; soft?: string } | undefined, d: DerivedColors): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["page", "soft"] as const) {
    const value = surfaces?.[key];
    if (value === undefined) continue;
    assertBrandHex(`surfaces.${key}`, value);
    const bg = toHex(parseHex(value));
    for (const text of [...LIGHT_INKS, d.primaryInk]) {
      const ratio = contrast(text, bg);
      if (ratio < TEXT_MIN) {
        throw new Error(`brand.colors.surfaces.${key} ${bg}: text ${text} reaches only ${ratio.toFixed(2)}:1 on it (needs ${TEXT_MIN}:1). Use a lighter colour.`);
      }
    }
    out[`--brand-surface-${key}`] = bg;
  }
  return out;
}

/** The CSS custom properties the brand plugin writes into <style id="brand-tokens">. */
export function brandColorVars(d: DerivedColors): Record<string, string> {
  return {
    "--brand-primary": d.primary,
    "--brand-accent": d.accent,
    "--on-primary": d.onPrimary,
    "--on-accent": d.onAccent,
    "--primary-ink-light": d.primaryInk,
    "--accent-ink-light": d.accentInk,
    "--primary-ink-dark": d.primaryInkDark,
    "--accent-ink-dark": d.accentInkDark,
  };
}
