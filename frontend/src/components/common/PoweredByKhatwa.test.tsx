import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KHATWA_SITE_URL } from "@/constants/khatwa";
import { PoweredByKhatwa } from "./PoweredByKhatwa";

const site = vi.hoisted(() => ({ live: false, enabled: true }));
vi.mock("@/constants/khatwa", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/constants/khatwa")>(),
  get KHATWA_SITE_LIVE() { return site.live; },
  get KHATWA_SIGNATURE_ENABLED() { return site.enabled; },
}));

// the server's answer for GET /api/client-config/: undefined data + no error = not answered yet
const config = vi.hoisted(() => ({ data: { powered_by_khatwa: true } as { powered_by_khatwa?: boolean } | undefined, isError: false }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: config.data, isError: config.isError }) }));

afterEach(() => {
  cleanup();
  config.data = { powered_by_khatwa: true };
  config.isError = false;
  site.live = false;
  site.enabled = true;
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
  render(<PoweredByKhatwa variant={variant} />);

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
  { dev: true, query: "mono-text", variant: "pill", expected: "text" },
  { dev: true, query: "mono-pill", variant: "text", expected: "pill" },
  { dev: true, query: "text", variant: "pill", expected: "text" },
  { dev: true, query: "B", variant: "pill", expected: "pill" },
  { dev: false, query: "mono-text", variant: "pill", expected: "pill" },
] as const)("renders $expected with DEV=$dev and khatwaSig=$query", ({ dev, query, variant, expected }) => {
  vi.stubEnv("DEV", dev);
  window.history.replaceState(null, "", `/?khatwaSig=${query}`);

  render(<PoweredByKhatwa variant={variant} />);
  expect(screen.getByText("Khatwa").closest(`.khatwa-signature-${expected}`)).toBeTruthy();
});

it("draws the mark in one colour, the text's own", () => {
  const { container } = render(<PoweredByKhatwa />);
  const svg = container.querySelector("svg");
  expect(svg?.getAttribute("fill")).toBe("currentColor");
  expect(container.querySelector("linearGradient, [fill^='url(']")).toBeNull();
  expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});

// jsdom resolves no custom properties: the footer and the accent are given as the colours the browser would compute
it.each([
  { name: "gold on maroon (El-Saeed)", footer: "rgb(44, 3, 10)", accent: "rgb(245, 181, 46)", low: false },
  { name: "yellow on a light footer", footer: "rgb(205, 218, 234)", accent: "rgb(253, 192, 31)", low: true },
  { name: "a gradient footer (cannot be measured)", footer: "rgb(255, 255, 255)", accent: "rgb(20, 83, 45)", low: true, image: "linear-gradient(red, blue)" },
  { name: "dark green on white", footer: "rgb(255, 255, 255)", accent: "rgb(20, 83, 45)", low: false },
  // 5.0:1 at full strength, but 3.5:1 as shown at rest (80%): AA is judged on what is shown
  { name: "mid green on white", footer: "rgb(255, 255, 255)", accent: "rgb(21, 128, 61)", low: true },
] as { name: string; footer: string; accent: string; low: boolean; image?: string }[])("$name: accent kept unless it fails AA (low=$low)", ({ footer, accent, low, image }) => {
  const style = document.createElement("style");
  style.textContent = `.khatwa-signature-wordmark { color: ${accent}; }`;
  document.head.append(style);
  try {
    const { container } = render(<footer style={{ backgroundColor: footer, backgroundImage: image }}><PoweredByKhatwa /></footer>);
    const root = container.querySelector(".khatwa-signature");
    expect(root?.getAttribute("data-contrast")).toBe(low ? "low" : null);
  } finally {
    style.remove();
  }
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
  expect(screen.getByText("Khatwa").closest(".khatwa-signature-text")).toBeTruthy();
});

describe("the server switch (powered_by_khatwa)", () => {
  it("renders nothing when the server says false", () => {
    config.data = { powered_by_khatwa: false };
    const { container } = render(<PoweredByKhatwa />);
    expect(container.innerHTML).toBe("");
  });

  it("shows it when the server says true or sends no key (an older server)", () => {
    render(<PoweredByKhatwa />);
    expect(screen.getByText("Khatwa")).toBeTruthy();
    cleanup();
    config.data = {};
    render(<PoweredByKhatwa />);
    expect(screen.getByText("Khatwa")).toBeTruthy();
  });

  it("renders nothing before the config answers, so a hidden client never sees a flash", () => {
    config.data = undefined;
    const { container } = render(<PoweredByKhatwa />);
    expect(container.innerHTML).toBe("");
  });

  it("shows it when the config failed (default ON)", () => {
    config.data = undefined;
    config.isError = true;
    render(<PoweredByKhatwa />);
    expect(screen.getByText("Khatwa")).toBeTruthy();
  });

  it("uses the cached answer at once: a cached false stays hidden", () => {
    config.data = { powered_by_khatwa: false };
    config.isError = true; // a failed refetch must not override data already held
    const { container } = render(<PoweredByKhatwa />);
    expect(container.innerHTML).toBe("");
  });
});
