/**
 * Vite plugin: injects brand metadata, favicon, fonts and colour tokens into index.html at build time,
 * so index.html never hardcodes a client. Used by frontend/ and dashboard/ vite configs.
 */
import type { BrandConfig } from "./brand.types";

/** Minimal structural Vite plugin type (avoids resolving `vite` from this shared folder). */
interface HtmlPlugin { name: string; transformIndexHtml: (html: string) => string }

export function brandHtml(brand: BrandConfig, variant: "student" | "admin"): HtmlPlugin {
  const c = brand.colors;
  return {
    name: "white-label-brand-html",
    transformIndexHtml(html: string) {
      const title = variant === "admin" ? brand.meta.adminTitle : brand.meta.title;
      return html
        .replace(/<html lang="[^"]*"/, `<html lang="${brand.meta.lang}"`)
        .replace(/<title>.*<\/title>/, `<title>${title}</title>`)
        .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${brand.assets.favicon}" />`)
        .replace(
          "</head>",
          `  <meta name="description" content="${brand.meta.description}" />\n` +
            `    <style id="brand-tokens">html:root{--color-atlantic:${c.primary};--color-astral:${c.secondary};` +
            `--color-gold:${c.accent};--brand-primary:${c.primary};--brand-secondary:${c.secondary};` +
            `--brand-accent:${c.accent};--brand-cta:${c.cta};}</style>\n  </head>`,
        );
    },
  };
}
