import type { BrandConfig, BrandTheme } from "./brand.types";
import { assertBrandHex, brandColorVars, brandSurfaceVars, deriveColors } from "./brand-colors";

/** A brand value is written into a <style> block, so it must stay a plain CSS value. */
function cssValue(key: string, value: string): string {
  if (/[<>{};]/.test(value)) throw new Error(`brand theme value for "${key}" contains <, >, {, } or ;: ${value}`);
  return value;
}

function declarations(vars: Record<string, string | undefined> | undefined, prefix: string): string {
  return Object.entries(vars ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([k, v]) => `--${prefix}${k}:${cssValue(k, v)};`)
    .join("");
}

/**
 * Student-app theme: fonts plus every `colors.theme` override. Light tokens go on the root only when it is
 * not dark; dark tokens on html.dark and on any .dark subtree. Both beat the defaults in index.css by
 * specificity. Only defined keys are written, so a brand without `theme` keeps the index.css defaults.
 */
function themeCss(brand: BrandConfig): string {
  const t: BrandTheme = brand.colors.theme ?? {};
  const root =
    `--font-body:${cssValue("fonts.body", brand.fonts.body)};` +
    `--font-display:${cssValue("fonts.display", brand.fonts.display)};` +
    declarations(t.palette, "color-") +
    declarations(t.shared, "");
  const light = declarations(t.light, "");
  const dark = declarations(t.dark, "");
  return (
    `html:root{${root}}` +
    (light ? `html:root:not(.dark){${light}}` : "") +
    (dark ? `html.dark,html .dark{${dark}}` : "")
  );
}

/** The style blocks shared by the deployed platform and the onboarding preview. */
export function buildBrandCss(brand: BrandConfig, includeTheme: boolean) {
  const c = brand.colors;
  for (const field of ["primary", "secondary", "accent"] as const) assertBrandHex(field, c[field]);
  const derived = deriveColors(c.primary, c.accent);
  const derivedVars = Object.entries({ ...brandColorVars(derived), ...brandSurfaceVars(c.surfaces, derived) })
    .map(([k, v]) => `${k}:${v};`).join("");
  const tokens = `html:root{--color-atlantic:${c.primary};--color-astral:${c.secondary};--color-gold:${c.accent};${derivedVars}}`;
  return { tokens, theme: includeTheme ? themeCss(brand) : "", warnings: derived.adjusted };
}
