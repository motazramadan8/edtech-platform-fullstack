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
});

it("shows a plain English signature in a right-to-left locale before launch", () => {
  const { container } = render(<div dir="rtl" lang="ar"><PoweredByKhatwa /></div>);
  const signature = screen.getByText("Powered by").closest('[lang="en"]');

  expect(signature?.textContent).toBe("Powered by Khatwa");
  expect(signature?.getAttribute("dir")).toBe("ltr");
  expect(signature?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("[href]")).toBeNull();
});

it("links the entire signature to the Khatwa site in a new tab after launch", () => {
  site.live = true;
  render(<PoweredByKhatwa tone="onLight" />);

  const link = screen.getByRole("link", { name: "Powered by Khatwa" });
  expect(link.getAttribute("href")).toBe(KHATWA_SITE_URL);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener");
  expect(link.getAttribute("lang")).toBe("en");
});
