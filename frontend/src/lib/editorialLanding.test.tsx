// The editorial landing (clients/_editorial-landing/): a made-up client's content, parts left out, bad files, no canvas.
import { cleanup, render, screen, within } from "@testing-library/react";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { landingTemplateDir } from "../../../clients/vite-brand-plugin";

const { holder, fx, server } = vi.hoisted(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null,
  })) as unknown as typeof window.matchMedia;
  return { holder: { brand: {} as unknown }, fx: { fail: false }, server: { contact: undefined as undefined | Record<string, string> } };
});
// The fixtures live under scripts/, which the image build's context does not have: read at test time, never imported.
const repo = join(process.cwd(), "..");
const read = (...path: string[]) => JSON.parse(readFileSync(join(repo, ...path), "utf8"));
const brand = read("scripts", "tests", "brand", "example", "brand.json");
const content = read("scripts", "tests", "brand", "editorial", "landing.json");

vi.mock("@client/brand", () => ({ BRAND: holder.brand }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { powered_by_khatwa: true, contact: server.contact }, isError: false }) }));
vi.mock("../../../clients/_editorial-landing/fx/initLandingFx", () => ({
  initLandingFx: () => { if (fx.fail) throw new Error("no motion"); return () => {}; },
}));
holder.brand = brand;
const { default: i18n } = await import("@/i18n");
const { EditorialLanding } = await import("../../../clients/_editorial-landing/EditorialLanding");
const { parseEditorial } = await import("../../../clients/_editorial-landing/types");
const { ROLE_KEYS, SHADE_KEYS, colourVars, withShades } = await import("../../../clients/_editorial-landing/colours");

const show = (raw: unknown) => render(<MemoryRouter><EditorialLanding content={raw} /></MemoryRouter>).container;
const without = (...keys: string[]) => Object.fromEntries(Object.entries(content).filter(([key]) => !keys.includes(key)));
const change = (path: string[], value: unknown) => {
  const copy = structuredClone(content);
  const last = path[path.length - 1];
  const parent = path.slice(0, -1).reduce((node, key) => node[key], copy);
  if (value === undefined) delete parent[last]; else parent[last] = value;
  return copy;
};

beforeEach(async () => {
  localStorage.clear();
  fx.fail = false;
  server.contact = undefined;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  await i18n.changeLanguage("en");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("EditorialLanding", () => {
  it("renders another client's content: its words, photo, colours and name, and nothing it did not write", () => {
    const page = show(content);
    const root = page.querySelector<HTMLElement>("[data-nav]")!.parentElement!;
    expect([root.dir, root.lang]).toEqual(["ltr", "en"]);
    expect(page.querySelector("h1")!.textContent).toBe("Maths thatmakes sense");
    expect(page.querySelector("[data-hero-portrait]")!.getAttribute("src")).toBe("/portrait.png");
    expect(screen.getAllByText("Start learning").length).toBeGreaterThan(2);
    expect(screen.getByText("“I stopped guessing.”")).toBeTruthy();
    expect(page.querySelector("[data-footer-word]")!.textContent).toBe("Academy");
    expect(root.style.getPropertyValue("--ed-brand")).toBe("#194e6b");
    expect(page.querySelector("footer")!.textContent).toContain("© 2026 Example Academy. All rights reserved.");
  });

  it("shows the Arabic text right to left when the app is in Arabic", async () => {
    await i18n.changeLanguage("ar");
    const page = show(content);
    const root = page.querySelector<HTMLElement>("[data-nav]")!.parentElement!;
    expect([root.dir, root.lang]).toEqual(["rtl", "ar"]);
    expect(page.querySelector("h1")!.textContent).toBe("رياضياتمفهومة وبسيطة");
    expect(screen.getByText("فكرة واحدة في المرة.")).toBeTruthy();
    expect(page.textContent).not.toMatch(/Start learning|Maths/);
    // the strips slide from the left edge, so they stay laid out left to right
    expect(page.querySelector("[data-marquee-row]")!.closest("[dir]")!.getAttribute("dir")).toBe("ltr");
  });

  it("leaves out each missing part, with its menu link", () => {
    const parts = { marquee: "[data-marquee]", learn: "#learn", testimonials: "#testimonials", finale: "#ed-final-title", pillars: "[data-hero-pillars]" };
    for (const [key, selector] of Object.entries(parts)) {
      expect(show(content).querySelector(selector), key).not.toBeNull();
      cleanup();
      const page = show(without(key));
      expect(page.querySelector(selector), key).toBeNull();
      screen.getByRole("button", { name: "Open menu" }).click();
      cleanup();
    }
    expect(show(content).querySelector("#chapter")).toBeNull(); // the fixture has none
  });

  it("links only the sections the page has", async () => {
    show(without("testimonials"));
    screen.getByRole("button", { name: "Open menu" }).click();
    const menu = within(await screen.findByRole("navigation", { name: "Main" }));
    expect(menu.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["#learn", "/login", "/register"]);
  });

  it("still makes a page from the required parts alone", () => {
    const page = show(without("pillars", "marquee", "learn", "testimonials", "finale"));
    expect(page.querySelector("main")!.children).toHaveLength(1);
    expect(page.querySelector("footer")).not.toBeNull();
  });

  it("shows text as text: what looks like markup or an entity is never read as HTML", () => {
    const page = show(change(["hero", "lead", "en"], "5 &lt; 6 &amp; [b](c) *d*"));
    expect(page.querySelector("[data-hero-copy] p")!.textContent).toBe("5 &lt; 6 &amp; [b](c) *d*");
  });

  it("takes the contact details from the brand, never from the content", () => {
    const page = show(content);
    expect(page.querySelector('a[href^="mailto:"]')!.textContent).toBe(brand.contact.email);
    expect(JSON.stringify(content)).not.toMatch(/contact|phone|whatsapp/i);
  });

  // The client's contact details are changed on the server, without a release: this page must follow.
  it("shows the contact details set on the server at run time, in place of the built-in ones", () => {
    server.contact = { phone: "010 1234 5678", email: "office@school.test", whatsapp: "+20 111 222 3335" };
    const footer = show(content).querySelector("footer")!;
    expect(footer.querySelector('a[href^="tel:"]')!.getAttribute("href")).toBe("tel:01012345678");
    expect(footer.querySelector('a[href^="mailto:"]')!.textContent).toBe("office@school.test");
    expect(footer.querySelector('a[href="https://wa.me/201112223335"]')).not.toBeNull();
    expect(footer.textContent).not.toContain(brand.contact.email);
    expect(footer.textContent).not.toContain(brand.contact.phone);
  });

  it("hides a contact line the server sets to nothing", () => {
    server.contact = { phone: "", email: "", whatsapp: "" };
    expect(show(content).querySelectorAll('footer a[href^="tel:"], footer a[href^="mailto:"], footer a[href^="https://wa.me"]')).toHaveLength(0);
  });

  it("stays whole without a canvas: no context, or getContext that throws", () => {
    expect(show(content).querySelector("main h1")).not.toBeNull();
    cleanup();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => { throw new Error("blocked"); });
    expect(show(content).querySelector("main h1")).not.toBeNull();
  });

  it("drops only the canvas when its effect fails while it starts", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ setTransform() { throw new Error("lost"); } } as never);
    const page = show(content);
    expect(page.querySelector("canvas")).toBeNull();
    expect(page.querySelector("main h1")).not.toBeNull();
  });

  it("shows the static page, without the intro curtain, when motion cannot start", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fx.fail = true;
    const page = show(content);
    expect(page.querySelector<HTMLElement>("[data-loader]")!.style.display).toBe("none");
  });
});

describe("parseEditorial", () => {
  it.each([
    ["another template", ["template"], "standard/1"],
    ["an unknown language setting", ["language"], "fr"],
    ["a missing required part", ["hero"], undefined],
    ["a text without the shown language", ["hero", "lead"], { ar: "نص" }],
    ["a text in an unknown language", ["hero", "lead"], { en: "a", fr: "b" }],
    ["HTML", ["hero", "lead", "en"], "<b>x</b>"],
    ["HTML in the language that is not shown", ["hero", "lead", "ar"], "<b>x</b>"],
    ["a template expression", ["hero", "lead", "en"], "${x}"],
    ["a text that is too long", ["cta", "label", "en"], "x".repeat(41)],
    ["a picture from elsewhere", ["hero", "portrait", "src"], "https://x.example/a.png"],
    ["a picture in the address", ["hero", "portrait", "src"], "data:image/png;base64,AA"],
    ["a link out of the app", ["cta", "href"], "//x.example"],
    ["a script link", ["cta", "href"], "javascript:alert(1)"],
    ["a colour that is not hex", ["palette", "light", "brand"], "red"],
    ["a shade that is not hex", ["palette", "light", "footer"], "url(x)"],
    ["a mark that is not path data", ["mark"], { width: 1, height: 1, base: "url(#x)" }],
    ["a phone number", ["hero", "lead", "en"], "Call +20 100 000 0000"],
    ["a wallet number in Arabic digits", ["hero", "lead", "ar"], "حول على ٠١٠٠٠٠٠٠٠٠٠"],
    ["an e-mail address", ["footer"], { tagline: { en: "me@school.test", ar: "x" } }],
    ["an unknown line art", ["art"], "paris"],
  ])("refuses %s", (_name, path, value) => {
    expect(() => parseEditorial(change(path, value), "en")).toThrow(/landing\.json/);
  });

  it("does not take years and prices for a phone number", () => {
    expect(() => parseEditorial(change(["hero", "lead", "en"], "2026-2027: 1,200 EGP, 95% pass"), "en")).not.toThrow();
  });
});

describe("the template's files", () => {
  it("sets every colour the template uses, from the ten roles alone", () => {
    const vars = Object.keys(colourVars(withShades(content.palette.light)));
    const dir = join(repo, "clients", "_editorial-landing");
    const code = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx|css)$/.test(f))
      .map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const used = new Set([...code.matchAll(/var\((--ed-[\w-]+)/g)].map((m) => m[1]));
    for (const other of ["--ed-serif", "--ed-sans", "--ed-pixel", "--ed-step"]) used.delete(other);
    expect([...used].filter((name) => !vars.includes(name))).toEqual([]);
    expect(code.match(/#[0-9a-f]{6}\b/gi)).toBeNull();
  });

  it("knows the same colours as the schema", () => {
    const { colours } = read("clients", "landing.editorial.schema.json").$defs;
    expect(Object.keys(colours.properties)).toEqual([...ROLE_KEYS, ...SHADE_KEYS]);
    expect(colours.required).toEqual([...ROLE_KEYS]);
  });

  it("every client's landing.json names a shared template; an editorial one is accepted by its parser", () => {
    for (const slug of readdirSync(join(repo, "clients"))) {
      const dir = join(repo, "clients", slug);
      const file = join(dir, "landing.json");
      if (!existsSync(file)) { if (existsSync(join(dir, "brand.ts"))) expect(landingTemplateDir(dir)).toBeNull(); continue; }
      expect(existsSync(landingTemplateDir(dir)!), slug).toBe(true);
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (raw.template === "editorial/1") expect(() => parseEditorial(raw, "ar"), slug).not.toThrow();
    }
  });
});
