// The standard landing (clients/_standard-landing/): renders the two shipped landings, refuses a bad shape.
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import awaad from "../../../clients/captain-english/landing.json";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StandardLanding } from "../../../clients/_standard-landing/StandardLanding";
import { parseLanding } from "../../../clients/_standard-landing/types";

// The English example client lives under scripts/ (the onboarding tests' fixture), which the image build's context does
// not have: read it at test time, never import it (an import is type-checked by `npm run build`).
const readExample = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), "..", "scripts", "tests", "brand", "example", name), "utf8"));
const example = readExample("landing.json");
const exampleBrand = readExample("brand.json");

// BRAND is whatever the test says: the Arabic client's own, or the English example's.
const { holder, arabicBrand } = vi.hoisted(() => {
  // jsdom has no matchMedia (gsap needs it when its plugins register); a browser without motion preference = none.
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null,
  })) as unknown as typeof window.matchMedia;
  const arabicBrand = {
    name: { primary: "Awaad", accent: "English" }, legalName: "عواد إنجلش", legalNameEn: "Awaad English",
    contact: { phone: "+20 100 000 0000", email: "a@b.example", address: "x" }, social: {},
    meta: { lang: "ar", dir: "rtl" }, assets: { iconmark: "/logos/iconmark.png" },
    fonts: { body: "sans-serif", display: "serif" }, copy: { rightsYear: 2026 },
  };
  return { holder: { brand: arabicBrand as unknown }, arabicBrand };
});
vi.mock("@client/brand", () => ({
  BRAND: new Proxy({}, { get: (_t, key) => (holder.brand as Record<string | symbol, unknown>)[key] }),
}));
let theme = { isDark: false, toggle: () => {} };
vi.mock("@/hooks/useTheme", () => ({ useTheme: () => theme }));

const englishBrand = { ...arabicBrand, ...exampleBrand, assets: { ...exampleBrand.assets, iconmark: "/iconmark.svg" } };

const show = (content: unknown) =>
  render(<MemoryRouter><StandardLanding content={content} /></MemoryRouter>);

beforeAll(() => {
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // jsdom has no canvas: the landing must cope
});
afterEach(cleanup);

describe("StandardLanding", () => {
  it("renders the Arabic client's content right to left, with the theme toggle (follow)", () => {
    holder.brand = arabicBrand;
    const { container } = show(awaad);
    const root = container.querySelector(".sl-landing") as HTMLElement;
    expect(root.getAttribute("dir")).toBe("rtl");
    expect(root.getAttribute("lang")).toBe("ar");
    for (const s of awaad.sections) expect(container.querySelector(`#${s.id}`)).not.toBeNull();
    expect(container.querySelector("#sl-finale-title")).not.toBeNull();
    expect(screen.getAllByText(awaad.hero.line1).length).toBeGreaterThan(0);
    expect(container.querySelector("[data-theme-toggle]")).not.toBeNull();
    expect(container.querySelectorAll("#sl-menu a, header a[href^='#']").length).toBeLessThanOrEqual(4);
    expect(root.style.getPropertyValue("--sl-brand")).toBe(awaad.palette.light.brand);
  });

  it("renders the showcase hero: chips, features, overlay word, navbar join button, and no free-session wording", () => {
    holder.brand = arabicBrand;
    const { container } = show(awaad);
    expect(awaad.hero.layout).toBe("showcase");
    for (const c of awaad.hero.chips) expect(screen.getAllByText(c.text).length).toBeGreaterThan(0);
    for (const f of awaad.hero.features) expect(screen.getAllByText(f.text).length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[data-pixel-line]")).toHaveLength(awaad.hero.overlayWord.split(" ").length);
    expect(screen.getAllByText(awaad.cta.navLabel).length).toBeGreaterThan(0);
    expect(container.querySelector("[data-hero-pixel]")).toBeNull(); // the classic hero's headline band is absent
    expect(container.querySelector("[data-footer-word]")).not.toBeNull(); // the giant client name stays in every footer
    expect(JSON.stringify(awaad)).not.toMatch(/جلسة|trial|تجريب/);
    expect(container.textContent).not.toMatch(/جلسة مجانية/);
  });

  it.each([
    ["uses the configured name", { ...awaad.footer, bigName: "AWAAD ENGLISH" }, "AWAAD ENGLISH"],
    ["falls back to the Arabic legal name", { tagline: awaad.footer.tagline }, arabicBrand.legalName],
  ])("renders the giant footer word and %s", (_name, footer, expected) => {
    holder.brand = arabicBrand;
    const { container } = show({ ...awaad, footer });
    const word = container.querySelector("[data-footer-word]");
    expect(word?.textContent).toBe(expected);
    expect(word?.getAttribute("dir")).toBe("auto");
  });

  it("renders the English example left to right, in the dark palette when the app is dark", () => {
    holder.brand = englishBrand;
    theme = { isDark: true, toggle: () => {} };
    const { container } = show(example);
    const root = container.querySelector(".sl-landing") as HTMLElement;
    expect(root.getAttribute("dir")).toBe("ltr");
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--sl-surface")).toBe(example.palette.dark.surface);
    for (const s of example.sections) expect(container.querySelector(`#${s.id}`)).not.toBeNull();
    expect(container.querySelectorAll("[data-marquee]")).toHaveLength(1);
    theme = { isDark: false, toggle: () => {} };
  });

  it("has no theme toggle and no dark palette use when the theme is light", () => {
    holder.brand = englishBrand;
    theme = { isDark: true, toggle: () => {} };
    const { container } = show({ ...example, theme: "light" });
    expect(container.querySelector("[data-theme-toggle]")).toBeNull();
    expect((container.querySelector(".sl-landing") as HTMLElement).dataset.theme).toBe("light");
    theme = { isDark: false, toggle: () => {} };
  });

  it("omits the marquee and the finale when the landing has none", () => {
    holder.brand = englishBrand;
    const { container } = show({ ...example, marquee: null, finale: undefined });
    expect(container.querySelector("[data-marquee]")).toBeNull();
    expect(container.querySelector("#sl-finale-title")).toBeNull();
  });

  it("does not crash without a canvas context (no 2D, no WebGL)", () => {
    holder.brand = englishBrand;
    expect(() => show(example)).not.toThrow();
    expect(document.querySelector("[data-pixel-field]")).not.toBeNull();
  });
});

describe("parseLanding", () => {
  it("accepts both shipped landings (showcase and classic)", () => {
    expect(parseLanding(awaad).hero.layout).toBe("showcase");
    expect(parseLanding(example).hero.layout).toBe("classic");
    expect(parseLanding(awaad).sections).toHaveLength(awaad.sections.length);
    expect(parseLanding(example).hero.portrait.src).toBe("/portrait.png");
  });

  it.each([
    ["not an object", 5],
    ["a wrong schema", { ...example, schema: "edtech-landing/2" }],
    ["a missing hero", { ...example, hero: undefined }],
    ["a colour that is not hex", { ...example, palette: { light: { ...example.palette.light, brand: "red" } } }],
    ["follow without a dark palette", { ...example, palette: { light: example.palette.light } }],
    ["an unknown section type", { ...example, sections: [{ type: "video", id: "v", title: "t" }] }],
    ["an empty section list", { ...example, sections: [] }],
    ["a showcase hero without chips", { ...awaad, hero: { ...awaad.hero, chips: undefined } }],
    ["a showcase hero without its overlay word", { ...awaad, hero: { ...awaad.hero, overlayWord: undefined } }],
    ["an icon outside the fixed set", { ...awaad, hero: { ...awaad.hero, chips: [{ icon: "rocket", text: "x" }] } }],
    ["an unknown layout", { ...example, hero: { ...example.hero, layout: "wide" } }],
    ["a classic hero without words", { ...example, hero: { ...example.hero, words: undefined } }],
  ])("refuses %s", (_name, bad) => {
    expect(() => parseLanding(bad)).toThrow(/landing\.json/);
  });
});
