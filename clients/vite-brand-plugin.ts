/**
 * Vite plugin: injects brand metadata, favicon, fonts and colour tokens into index.html at build time,
 * so index.html never hardcodes a client. Used by frontend/ and dashboard/ vite configs.
 */
import type { BrandConfig, BrandTheme } from "./brand.types";

/** Minimal structural Vite plugin type (avoids resolving `vite` from this shared folder). */
interface HtmlPlugin { name: string; transformIndexHtml: (html: string) => string }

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

export function brandHtml(brand: BrandConfig, variant: "student" | "admin"): HtmlPlugin {
  const c = brand.colors;
  return {
    name: "white-label-brand-html",
    transformIndexHtml(html: string) {
      const title = variant === "admin" ? brand.meta.adminTitle : brand.meta.title;
      // The staff dashboard has its own design system (and its own --background etc.): no theme there.
      const theme = variant === "student" ? `\n    <style id="brand-theme">${themeCss(brand)}</style>` : "";
      return html
        .replace(/<html lang="[^"]*"/, `<html lang="${brand.meta.lang}"`)
        .replace(/<title>.*<\/title>/, `<title>${title}</title>`)
        .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${brand.assets.favicon}" />`)
        .replace(
          "</head>",
          `  <meta name="description" content="${brand.meta.description}" />\n` +
            `    <style id="brand-tokens">html:root{--color-atlantic:${c.primary};--color-astral:${c.secondary};` +
            `--color-gold:${c.accent};--brand-primary:${c.primary};--brand-secondary:${c.secondary};` +
            `--brand-accent:${c.accent};--brand-cta:${c.cta};}</style>${theme}\n  </head>`,
        );
    },
  };
}
