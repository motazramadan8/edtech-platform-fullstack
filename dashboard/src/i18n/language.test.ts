import { afterEach, expect, it, vi } from "vitest";
import { BRAND } from "@client/brand";
import { initialLanguage } from "./index";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("a browser where nobody chose opens in the client's default, and a choice always wins", () => {
  expect(initialLanguage("ar")).toBe("ar");
  expect(initialLanguage("en")).toBe("en");
  localStorage.setItem("dashboard_lang", "en");
  expect(initialLanguage("ar")).toBe("en");
  localStorage.setItem("dashboard_lang", "ar");
  expect(initialLanguage("en")).toBe("ar");
});

it("a client that sets nothing stays in English, as before", () => {
  expect(BRAND.meta.staffLang).toBeUndefined();
  expect(initialLanguage()).toBe("en");
});

it("storage unavailable: the client's default", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  expect(initialLanguage("ar")).toBe("ar");
});
