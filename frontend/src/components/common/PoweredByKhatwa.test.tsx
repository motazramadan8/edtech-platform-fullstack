import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KHATWA_SITE_URL } from "@/constants/khatwa";
import { PoweredByKhatwa } from "./PoweredByKhatwa";

const site = vi.hoisted(() => ({ live: false }));
vi.mock("@/constants/khatwa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/constants/khatwa")>(),
  get KHATWA_SITE_LIVE() { return site.live; },
}));

afterEach(() => {
  cleanup();
  site.live = false;
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

const variants = ["pill", "text"] as const;

it.each(variants)("renders the %s as plain text before launch", (variant) => {
  const { container } = render(<div dir="rtl" lang="ar"><PoweredByKhatwa variant={variant} /></div>);

  const signature = screen.getByText("Khatwa").closest('[lang="en"]');
  expect(signature?.getAttribute("dir")).toBe("ltr");
  expect(signature?.textContent).toBe("Powered by Khatwa");
  expect(signature?.classList.contains(`khatwa-signature-${variant}`)).toBe(true);
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("[href]")).toBeNull();
});

it.each(variants)("links the %s after launch", (variant) => {
  site.live = true;
  render(<PoweredByKhatwa variant={variant} tone="onLight" />);

  const link = screen.getByRole("link", { name: "Powered by Khatwa" });
  expect(link.getAttribute("href")).toBe(KHATWA_SITE_URL);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener");
  expect(link.textContent?.includes("↗")).toBe(variant === "pill");
});

it("defaults to the pill", () => {
  render(<PoweredByKhatwa />);
  expect(screen.getByText("Khatwa").closest(".khatwa-signature-pill")).toBeTruthy();
});

it.each([
  { dev: true, query: "text", variant: "pill", expected: "text" },
  { dev: true, query: "pill", variant: "text", expected: "pill" },
  { dev: true, query: "B", variant: "pill", expected: "pill" },
  { dev: false, query: "text", variant: "pill", expected: "pill" },
] as const)("renders $expected with DEV=$dev and khatwaSig=$query", ({ dev, query, variant, expected }) => {
  vi.stubEnv("DEV", dev);
  window.history.replaceState(null, "", `/?khatwaSig=${query}`);

  render(<PoweredByKhatwa variant={variant} />);
  expect(screen.getByText("Khatwa").closest(`.khatwa-signature-${expected}`)).toBeTruthy();
});
