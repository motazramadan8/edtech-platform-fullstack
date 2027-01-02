/**
 * Vite plugin: injects brand metadata, favicon, fonts and colour tokens into index.html at build time,
 * so index.html never hardcodes a client. Used by frontend/ and dashboard/ vite configs.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BrandConfig } from "./brand.types";
import { buildBrandCss } from "./brand-css";

/**
 * The selected client's static files: clients/<slug>/public/student/ (student app) or .../dashboard/ (staff
 * dashboard), used as Vite's publicDir in dev and build, so only that client's files are served or copied.
 * Each file is served from the site root (clients/<slug>/public/student/logo.svg → /logo.svg).
 * Fails fast when a path in brand.assets has no file (the dashboard only needs the favicon).
 */

/** Brand text written into index.html: escaped for HTML text and double-quoted attributes. */
export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A URL in a double-quoted attribute: & stays as is (valid there, and the fonts query string has several). */
export function escUrl(value: string): string {
  return value.replace(/</g, "%3C").replace(/>/g, "%3E").replace(/"/g, "%22");
}

export function clientPublicDir(clientDir: string, brand: BrandConfig, variant: "student" | "dashboard"): string {
  const dir = path.join(clientDir, "public", variant);
  const used = variant === "student" ? Object.entries(brand.assets) : [["favicon", brand.assets.favicon]];
  const missing = used.filter(([, url]) => !existsSync(path.join(dir, url.replace(/^\//, ""))));
  if (missing.length) {
    throw new Error(
      `clients/${path.basename(clientDir)}: brand.assets ${missing.map(([k, u]) => `${k} (${u})`).join(", ")} ` +
        `not found in public/${variant}/`,
    );
  }
  return dir;
}

/** The shared landing templates, by the `template` a landing.json names. */
const LANDING_TEMPLATES: Record<string, string> = { "standard/1": "_standard-landing", "editorial/1": "_editorial-landing" };

/** The folder of the shared template the client's landing.json renders with, or null for a client without one. */
export function landingTemplateDir(clientDir: string): string | null {
  const file = path.join(clientDir, "landing.json");
  if (!existsSync(file)) return null;
  const { template } = JSON.parse(readFileSync(file, "utf8")) as { template?: string };
  const folder = template && Object.hasOwn(LANDING_TEMPLATES, template) ? LANDING_TEMPLATES[template] : undefined;
  if (!folder) throw new Error(`clients/${path.basename(clientDir)}/landing.json: unknown template ${JSON.stringify(template)}`);
  return path.resolve(clientDir, "..", folder);
}

/**
 * robots.txt for the student app: the public pages stay crawlable; the signed-in areas (router/index.tsx) are not.
 * Prefix rules: /courses also covers every course, module, lecture and assessment page.
 */
const STUDENT_ROBOTS = ["User-agent: *", "Allow: /",
  ...["/dashboard", "/results", "/courses", "/cart", "/checkout", "/orders", "/account", "/parent-dashboard",
    "/pending-approval"].map((p) => `Disallow: ${p}`)].join("\n") + "\n";

/** Minimal structural Vite plugin type for a virtual module. */
interface ModulePlugin { name: string; resolveId: (id: string) => string | null; load: (id: string) => string | null }

/**
 * The client's icon mark (brand.assets.iconmark, in public/student/) for an app whose public folder does not hold it
 * (the staff dashboard): `import iconmark from "virtual:brand-iconmark"` gives its URL. Only this one file is
 * bundled. The build stops if the file is missing, like a missing public asset.
 */
export const ICONMARK_MODULE = "virtual:brand-iconmark";
export function brandIconmark(clientDir: string, brand: BrandConfig): ModulePlugin {
  const file = path.join(clientDir, "public", "student", brand.assets.iconmark.replace(/^\//, ""));
  if (!existsSync(file)) {
    throw new Error(`clients/${path.basename(clientDir)}: brand.assets iconmark (${brand.assets.iconmark}) not found in public/student/`);
  }
  const resolved = `\0${ICONMARK_MODULE}`;
  return {
    name: "brand-iconmark",
    resolveId: (id) => (id === ICONMARK_MODULE ? resolved : null),
    load: (id) => (id === resolved ? `export { default } from ${JSON.stringify(`${file}?url`)};` : null),
  };
}

/** Minimal structural Vite plugin type (avoids resolving `vite` from this shared folder). */
interface HtmlPlugin {
  name: string;
  configResolved: (config: { publicDir: string }) => void;
  transformIndexHtml: (html: string) => string;
  generateBundle(this: {
    emitFile: (asset: { type: "asset"; fileName: string; source: string }) => string;
  }): void;
}

export function brandHtml(brand: BrandConfig, variant: "student" | "admin"): HtmlPlugin {
  const href = brand.fonts.googleFontsHref;
  if (href !== undefined && (!href.startsWith("https://fonts.googleapis.com/") || /["<>]/.test(href))) {
    throw new Error("brand.fonts.googleFontsHref must be a Google Fonts HTTPS URL without quotes or angle brackets");
  }
  for (const [key, url] of Object.entries({ ...brand.social, supportUrl: brand.supportUrl })) {
    if (url !== undefined && (!url.startsWith("https://") || !URL.canParse(url))) {
      throw new Error(`brand ${key} must be an HTTPS URL`);
    }
  }
  if (brand.contact.whatsapp !== undefined && !/^\+?[0-9 ]{8,20}$/.test(brand.contact.whatsapp)) {
    throw new Error("brand.contact.whatsapp must match an optional + followed by 8–20 digits or spaces");
  }
  const css = buildBrandCss(brand, variant === "student");
  for (const note of css.warnings) console.warn(`[brand colours] ${note}`);
  let publicDir = "";
  return {
    name: "white-label-brand-html",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle() {
      if (publicDir && existsSync(path.join(publicDir, "robots.txt"))) return;
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: variant === "student"
          ? STUDENT_ROBOTS
          : "User-agent: *\nDisallow: /\n",
      });
    },
    transformIndexHtml(html: string) {
      const title = variant === "admin" ? brand.meta.adminTitle : brand.meta.title;
      const locale = brand.meta.lang.startsWith("ar") ? "ar_EG" : "en_US";
      // The staff dashboard has its own design system (and its own --background etc.): no theme there.
      const theme = css.theme ? `\n    <style id="brand-theme">${css.theme}</style>` : "";
      return html
        .replace(/^([ \t]*)%BRAND_FONTS%[ \t]*(\r?\n|$)/m, (_, indent, newline) =>
          href ? `${indent}<link href="${escUrl(href)}" rel="stylesheet" />${newline}` : "",
        )
        // Function replacers only: a string replacement would expand $&, $', $1 found in brand text.
        .replace(/<html lang="[^"]*"/, () => `<html lang="${esc(brand.meta.lang)}"`)
        .replace(/<title>.*<\/title>/, () => `<title>${esc(title)}</title>`)
        .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="${esc(brand.assets.favicon)}" />`)
        .replace(
          "</head>",
          () => `  <meta name="description" content="${esc(brand.meta.description)}" />\n` +
            `    <meta name="theme-color" content="${esc(brand.colors.primary)}" />\n` +
            `    <meta property="og:type" content="${esc("website")}" />\n` +
            `    <meta property="og:title" content="${esc(title)}" />\n` +
            `    <meta property="og:description" content="${esc(brand.meta.description)}" />\n` +
            `    <meta property="og:site_name" content="${esc(brand.meta.title)}" />\n` +
            `    <meta property="og:locale" content="${esc(locale)}" />\n` +
            `    <meta name="twitter:card" content="${esc("summary")}" />\n` +
            `    <style id="brand-tokens">${css.tokens}</style>${theme}\n  </head>`,
        );
    },
  };
}
