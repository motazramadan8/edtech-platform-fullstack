import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KHATWA_SITE_URL } from "@/constants/khatwa";
import { PoweredByKhatwa } from "./PoweredByKhatwa";

const site = vi.hoisted(() => ({ live: false, lang: "ar" }));
vi.mock("@/constants/khatwa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/constants/khatwa")>(),
  get KHATWA_SITE_LIVE() { return site.live; },
}));
vi.mock("@client/brand", async (importOriginal) => {
  const { BRAND } = await importOriginal<typeof import("@client/brand")>();
  return { BRAND: { ...BRAND, meta: { ...BRAND.meta, get lang() { return site.lang; } } } };
});

afterEach(() => {
  cleanup();
  site.live = false;
  site.lang = "ar";
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

const variants = [
  { variant: "A", copy: "Powered by" },
  { variant: "B", copy: "Crafted by" },
  { variant: "C", copy: "منصات تعليمية باسمك" },
] as const;

it.each(variants)("renders variant $variant as plain text before launch", ({ variant, copy }) => {
  const { container } = render(<div dir="rtl" lang="ar"><PoweredByKhatwa variant={variant} /></div>);

  const wordmark = screen.getByText("Khatwa");
  expect(wordmark.closest('[lang="en"]')?.getAttribute("dir")).toBe("ltr");
  expect(screen.getByText(copy)).toBeTruthy();
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("[href]")).toBeNull();
});

it.each(variants)("links all of variant $variant after launch", ({ variant, copy }) => {
  site.live = true;
  render(<PoweredByKhatwa variant={variant} tone="onLight" />);

  const link = screen.getByRole("link", { name: /Khatwa/i });
  expect(link.contains(screen.getByText(copy))).toBe(true);
  expect(link.getAttribute("href")).toBe(KHATWA_SITE_URL);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener");
});

it("renders the Arabic tagline with Arabic direction and language", () => {
  render(<PoweredByKhatwa variant="C" />);
  const tagline = screen.getByText("منصات تعليمية باسمك");
  expect(tagline.closest('[lang="ar"]')?.getAttribute("dir")).toBe("rtl");
});

it("uses the English tagline for an English brand", () => {
  site.lang = "en";
  render(<PoweredByKhatwa variant="C" />);
  const tagline = screen.getByText("Your academy. Our platform.");
  expect(tagline.closest('[lang="en"]')?.getAttribute("dir")).toBe("ltr");
});

it("defaults to the glass badge", () => {
  render(<PoweredByKhatwa />);
  expect(screen.getByText("Powered by")).toBeTruthy();
});

it.each([
  { dev: true, query: "B", copy: "Crafted by" },
  { dev: true, query: "invalid", copy: "Powered by" },
  { dev: false, query: "B", copy: "Powered by" },
])("renders '$copy' with DEV=$dev and khatwaSig=$query", ({ dev, query, copy }) => {
  vi.stubEnv("DEV", dev);
  window.history.replaceState(null, "", `/?khatwaSig=${query}`);

  render(<PoweredByKhatwa variant="A" />);
  expect(screen.getByText(copy)).toBeTruthy();
});
