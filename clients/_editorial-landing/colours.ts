/**
 * The editorial landing's colours. landing.json gives ten roles; every other shade on the page is either written in the
 * file too (an exact design) or mixed from the roles, so a client can fill in ten colours and get a whole page.
 *
 * The page's CSS holds no colour of its own: `colourVars` sets them all as --ed-* variables on the root element. A
 * see-through shade is an 8-digit hex (not color-mix()), which keeps gradients blending in sRGB in every browser.
 */
import type { CSSProperties } from "react";
import { mix, parseHex } from "../brand-colors";

export const ROLE_KEYS = ["brand", "brandDeep", "brandBright", "highlight", "accent", "accentDeep", "surface", "surfaceAlt", "ink", "body"] as const;
export const SHADE_KEYS = [
  "accentHover", "accentLight", "mark", "heroTop", "heroMid", "heroEdge", "washMid", "washLow", "washBase", "photoGlow",
  "finaleTop", "finaleMid", "finaleEdge", "footer", "headline", "pixels", "menuShadow",
] as const;
type Role = (typeof ROLE_KEYS)[number];
type Shade = (typeof SHADE_KEYS)[number];
export type Colours = Record<Role, string> & Partial<Record<Shade, string>>;
export type FullColours = Record<Role | Shade, string>;

export function withShades(c: Colours): FullColours {
  const white = "#ffffff";
  const black = "#000000";
  return {
    accentHover: mix(c.accent, white, 0.12),
    accentLight: mix(c.accent, white, 0.3),
    mark: c.brand,
    heroTop: mix(c.surface, white, 0.4),
    heroMid: mix(c.surface, c.brand, 0.03),
    heroEdge: mix(c.surface, c.brand, 0.12),
    washMid: mix(c.brandBright, c.brand, 0.5),
    washLow: mix(c.brand, c.brandDeep, 0.1),
    washBase: mix(c.brand, c.brandDeep, 0.35),
    photoGlow: c.brandBright,
    finaleTop: mix(c.brand, c.brandBright, 0.3),
    finaleMid: mix(c.brand, c.brandDeep, 0.7),
    finaleEdge: mix(c.brandDeep, black, 0.25),
    footer: mix(c.brandDeep, black, 0.45),
    headline: mix(white, c.brandBright, 0.07),
    pixels: mix(white, c.brandBright, 0.12),
    menuShadow: mix(c.brandDeep, black, 0.5),
    ...c,
  };
}

/** The see-through shades the CSS and the class names use: --ed-<role>-<percent>. */
const ALPHAS: Partial<Record<Role | Shade, number[]>> = {
  brand: [5, 8, 14],
  brandDeep: [25, 40, 45, 55, 60, 70],
  accent: [0, 14, 18, 20, 55],
  surface: [78],
  headline: [94],
  menuShadow: [60],
};

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const alphaHex = (percent: number) => Math.round((percent / 100) * 255).toString(16).padStart(2, "0");

export function colourVars(c: FullColours): CSSProperties {
  const vars: Record<string, string> = {};
  for (const key of [...ROLE_KEYS, ...SHADE_KEYS]) {
    vars[`--ed-${kebab(key)}`] = c[key];
    for (const percent of ALPHAS[key] ?? []) vars[`--ed-${kebab(key)}-${percent}`] = c[key] + alphaHex(percent);
  }
  return vars as CSSProperties;
}

/** rgba() for an inline style. */
export const rgba = (hex: string, alpha: number, separator = ","): string =>
  `rgba(${parseHex(hex).join(separator)}${separator}${alpha})`;
