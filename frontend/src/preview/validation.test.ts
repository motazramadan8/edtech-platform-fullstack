import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateBrand } from "./validation";

const example = JSON.parse(readFileSync(
  resolve(process.cwd(), "../scripts/tests/brand/example/brand.json"), "utf8",
));

describe("brand schema", () => {
  it("accepts the example and a valid hosted API origin", () => {
    expect(validateBrand(example)).toEqual([]);
    expect(validateBrand({ ...example, apiOrigin: "https://platform.example.com" })).toEqual([]);
  });

  it.each([
    ["colors.primary", { colors: { ...example.colors, primary: "red" } }],
    ["meta.lang", { meta: { ...example.meta, lang: "fr" } }],
    ["name.primary", { name: { accent: "" } }],
    ["name.primary", { name: { ...example.name, primary: 'Value ${bad}' } }],
    ["legalName", { legalName: "\ud800" }],
    ["slug", { slug: "example\n" }],
    ["copy.rightsYear", { copy: { ...example.copy, rightsYear: true } }],
    ["copy.rightsYear", { copy: { ...example.copy, rightsYear: 2101 } }],
    ["colors.theme.palette.unknown", { colors: { ...example.colors, theme: { palette: { unknown: "#123" } } } }],
    ["colors.theme.dark.background", { colors: { ...example.colors, theme: { dark: { background: "url(x)" } } } }],
    ["apiOrigin", { apiOrigin: "http://example.com" }],
    ["extra", { extra: "unknown" }],
  ] as const)("reports %s", (path, patch) => {
    expect(validateBrand({ ...example, ...patch })).toContainEqual({ path, message: expect.any(String) });
  });
});
