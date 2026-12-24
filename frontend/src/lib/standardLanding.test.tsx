// The standard landing (clients/_standard-landing/): renders the two shipped landings, refuses a bad shape.
import { render, screen, cleanup, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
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
const level = { title: "Level one", desc: "Build your foundation", tags: ["Starter"], cta: { text: "Enroll", href: "/register" } };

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
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { powered_by_khatwa: true }, isError: false }) }));
const khatwaFlag = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/constants/khatwa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/constants/khatwa")>(),
  get KHATWA_SIGNATURE_ENABLED() { return khatwaFlag.enabled; },
}));

const englishBrand = { ...arabicBrand, ...exampleBrand, assets: { ...exampleBrand.assets, iconmark: "/iconmark.svg" } };

const show = (content: unknown) =>
  render(<MemoryRouter><StandardLanding content={content} /></MemoryRouter>);

beforeAll(() => {
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // jsdom has no canvas: the landing must cope
});
afterEach(cleanup);

describe("StandardLanding", () => {
  it("shows the configured navbar name with automatic direction and keeps the footer name", () => {
    holder.brand = arabicBrand;
    const { container } = show({ ...awaad, brand: { navName: "Awaad English" } });
    const navName = within(container.querySelector("header")!).getByText("Awaad English");
    expect(navName.getAttribute("dir")).toBe("auto");
    expect(within(container.querySelector("footer")!).getByText(arabicBrand.legalName)).toBeTruthy();
  });

  it("shows no Khatwa signature while it waits for the new brand", () => {
    holder.brand = arabicBrand;
    const { container } = show(awaad);
    expect(within(container.querySelector("footer")!).queryByText("Powered by")).toBeNull();
  });

  it("renders the Khatwa signature after the copyright in the footer bottom bar", () => {
    khatwaFlag.enabled = true;
    onTestFinished(() => { khatwaFlag.enabled = false; });
    holder.brand = arabicBrand;
    const { container } = show(awaad);
    const footer = container.querySelector("footer")!;
    const signature = within(footer).getByText("Powered by").closest('[lang="en"]');
    expect(signature?.textContent).toBe("Powered by Khatwa");
    expect(signature?.previousElementSibling?.textContent).toMatch(/^© 2026 .*جميع الحقوق محفوظة/);
    expect(footer.lastElementChild?.contains(signature)).toBe(true);
    expect(footer.lastElementChild?.previousElementSibling?.firstElementChild?.hasAttribute("data-footer-word")).toBe(true);
  });

  it("renders the four configured levels with tags, CTA destinations, and Arabic placeholders", () => {
    holder.brand = arabicBrand;
    show(awaad);
    const levels = within(screen.getByRole("region", { name: "اختر مستواك" }));
    const cards = levels.getAllByRole("article");
    expect(cards).toHaveLength(4);
    const grades = parseLanding(awaad).sections.find((section) => section.id === "grades");
    if (grades?.type !== "levels") throw new Error("Expected a levels section");
    grades.items.forEach((item, index) => {
      const card = within(cards[index]);
      expect(card.getByRole("heading", { name: item.title })).toBeTruthy();
      item.tags.forEach((tag) => expect(card.getByText(tag)).toBeTruthy());
      expect(card.getByRole("link", { name: item.cta.text }).getAttribute("href")).toBe(awaad.cta.href);
      expect(card.getByRole("img", { name: "صورة مؤقتة — استبدلها بصورة المستوى" })).toBeTruthy();
    });
  });

  it("supports an English placeholder, a supplied image, and distinct level CTA destinations", () => {
    holder.brand = englishBrand;
    show({
      ...example,
      sections: [{
        type: "levels", id: "grades", title: "Levels", items: [
          level,
          { ...level, title: "Level two", image: "/level-two.webp", tags: [], cta: { text: "See levels", href: "#grades" } },
        ],
      }],
    });
    expect(screen.getByRole("img", { name: "Placeholder image — replace with the level photo" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Level two" }).getAttribute("src")).toBe("/level-two.webp");
    expect(screen.getByRole("link", { name: "See levels" }).getAttribute("href")).toBe("#grades");
  });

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
  it("defaults hero parallax to false", () => {
    expect(parseLanding(example).hero.parallax).toBe(false);
    expect(parseLanding({ ...awaad, hero: { ...awaad.hero, parallax: undefined } }).hero.parallax).toBe(false);
    expect(parseLanding(awaad).hero.parallax).toBe(true);
  });

  it("refuses a level with more than three tags", () => {
    const sections = [{ type: "levels", id: "grades", title: "Levels", items: [{ ...level, tags: ["a", "b", "c", "d"] }] }];
    expect(() => parseLanding({ ...example, sections })).toThrow(/items\[0\]\.tags/);
  });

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
