import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildBrandCss } from "../../../clients/brand-css";
import { brandHtml } from "../../../clients/vite-brand-plugin";
import type { BrandConfig } from "../../../clients/brand.types";

const example: BrandConfig = JSON.parse(readFileSync(
  resolve(process.cwd(), "../scripts/tests/brand/example/brand.json"), "utf8",
));

describe("brand stylesheet compatibility", () => {
  it.each(["student", "admin"] as const)("preserves the original %s style blocks byte for byte", (variant) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const html = brandHtml(example, variant).transformIndexHtml("<head></head>");
      const styles = html.match(/<style id="brand-[^"]+">.*?<\/style>/g)?.join("\n");
      expect(styles).toMatchSnapshot();
      const css = buildBrandCss(example, variant === "student");
      expect(styles).toBe([
        `<style id="brand-tokens">${css.tokens}</style>`,
        ...(css.theme ? [`<style id="brand-theme">${css.theme}</style>`] : []),
      ].join("\n"));
    } finally {
      warn.mockRestore();
    }
  });
});
