import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KHATWA_SITE_URL } from "@/constants/khatwa";
import { PoweredByKhatwa } from "./PoweredByKhatwa";

const site = vi.hoisted(() => ({ live: false, enabled: true }));
vi.mock("@/constants/khatwa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/constants/khatwa")>(),
  get KHATWA_SITE_LIVE() { return site.live; },
  get KHATWA_SIGNATURE_ENABLED() { return site.enabled; },
}));

afterEach(() => {
  cleanup();
  site.live = false;
  site.enabled = true;
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

const variants = ["pill", "text"] as const;

it.each(variants)("renders the %s as plain text before launch", (variant) => {
  const { container } = render(<div dir="rtl" lang="ar"><PoweredByKhatwa variant={variant} /></div>);

  const signature = screen.getByRole("img", { name: "Khatwa" }).closest('[lang="en"]');
  expect(signature?.getAttribute("dir")).toBe("ltr");
  expect(signature?.textContent).toBe("Powered by ");
  expect(signature?.classList.contains(`khatwa-signature-${variant}`)).toBe(true);
  expect(container.querySelector("[href]")).toBeNull();
});

it.each(variants)("links the %s after launch", (variant) => {
  site.live = true;
  render(<PoweredByKhatwa variant={variant} />);

  const link = screen.getByRole("link", { name: "Powered by Khatwa" });
  expect(link.getAttribute("href")).toBe(KHATWA_SITE_URL);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener");
  expect(link.textContent?.includes("↗")).toBe(variant === "pill");
});

it("defaults to the pill", () => {
  render(<PoweredByKhatwa />);
  expect(screen.getByRole("img", { name: "Khatwa" }).closest(".khatwa-signature-pill")).toBeTruthy();
});

it.each([
  { dev: true, query: "mono-text", variant: "pill", expected: "text" },
  { dev: true, query: "mono-pill", variant: "text", expected: "pill" },
  { dev: true, query: "text", variant: "pill", expected: "text" },
  { dev: true, query: "B", variant: "pill", expected: "pill" },
  { dev: false, query: "mono-text", variant: "pill", expected: "pill" },
] as const)("renders $expected with DEV=$dev and khatwaSig=$query", ({ dev, query, variant, expected }) => {
  vi.stubEnv("DEV", dev);
  window.history.replaceState(null, "", `/?khatwaSig=${query}`);

  render(<PoweredByKhatwa variant={variant} />);
  expect(screen.getByRole("img", { name: "Khatwa" }).closest(`.khatwa-signature-${expected}`)).toBeTruthy();
});

it("draws the brand-v1 wordmark in one colour, never a colour of its own", () => {
  const { container } = render(<PoweredByKhatwa />);
  const svg = container.querySelector("svg");
  expect(svg?.getAttribute("viewBox")).toBe("0 0 550 125");
  expect(svg?.getAttribute("fill")).toBe("currentColor");
  expect(svg?.querySelectorAll("path")).toHaveLength(1);
  expect(container.querySelector("linearGradient, [fill^='url('], [style]")).toBeNull();
  // no Khatwa blue (#1476EF), no hex or rgb() anywhere in the markup
  expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
});

// jsdom resolves no custom properties: footers are given as the colours the browser would compute
it.each([
  { name: "El-Saeed maroon", footer: "rgb(44, 3, 10)", tone: "light" },
  { name: "Awaad dark navy", footer: "rgb(2, 23, 50)", tone: "light" },
  { name: "a light footer", footer: "rgb(244, 245, 247)", tone: "dark" },
  { name: "white", footer: "rgb(255, 255, 255)", tone: "dark" },
  { name: "a mid grey that favours white", footer: "rgb(90, 90, 90)", tone: "light" },
  { name: "a gradient footer (cannot be measured)", footer: "rgb(255, 255, 255)", tone: null, image: "linear-gradient(red, blue)" },
] as { name: string; footer: string; tone: "light" | "dark" | null; image?: string }[])("$name: ink tone $tone", ({ footer, tone, image }) => {
  const { container } = render(<footer style={{ backgroundColor: footer, backgroundImage: image }}><PoweredByKhatwa /></footer>);
  expect(container.querySelector(".khatwa-signature")?.getAttribute("data-tone")).toBe(tone);
});

it("re-measures after a theme switch", async () => {
  const { container } = render(<footer style={{ backgroundColor: "rgb(255, 255, 255)" }}><PoweredByKhatwa /></footer>);
  const footer = container.querySelector("footer") as HTMLElement;
  expect(container.querySelector(".khatwa-signature")?.getAttribute("data-tone")).toBe("dark");
  footer.style.backgroundColor = "rgb(10, 10, 12)";
  document.documentElement.classList.add("dark");
  await new Promise((r) => setTimeout(r, 0));
  expect(container.querySelector(".khatwa-signature")?.getAttribute("data-tone")).toBe("light");
  document.documentElement.classList.remove("dark");
});

it("renders nothing while the signature is off", () => {
  site.enabled = false;
  vi.stubEnv("DEV", false);
  const { container } = render(<PoweredByKhatwa />);
  expect(container.innerHTML).toBe("");
});

it("still shows the dev preview while the signature is off", () => {
  site.enabled = false;
  vi.stubEnv("DEV", true);
  window.history.replaceState(null, "", "/?khatwaSig=mono-text");
  render(<PoweredByKhatwa />);
  expect(screen.getByRole("img", { name: "Khatwa" }).closest(".khatwa-signature-text")).toBeTruthy();
});
