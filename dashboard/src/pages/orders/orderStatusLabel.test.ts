/* An order's status chip is in the UI language (from the status code), never the server's fixed-language text. */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { fmtDate, orderStatusLabel } from "./useOrdersList";

afterEach(async () => { await i18n.changeLanguage("en"); });

describe("orderStatusLabel", () => {
  it("uses the UI language for every known status, whatever the server sent", async () => {
    await i18n.changeLanguage("ar");
    expect(orderStatusLabel({ status: "PENDING", status_display: "Pending" })).toBe("بانتظار التفعيل");
    expect(orderStatusLabel({ status: "PAID", status_display: "Paid" })).toBe("مقبولة");
    expect(orderStatusLabel({ status: "CANCELLED", status_display: "Cancelled" })).toBe("ملغاة");
    await i18n.changeLanguage("en");
    expect(orderStatusLabel({ status: "PENDING", status_display: "بانتظار تفعيل الترخيص" })).toBe("To activate");
    expect(orderStatusLabel({ status: "PAID", status_display: "مدفوع / مُفعّل" })).toBe("Approved");
  });

  it("falls back to the server's text for a status it does not know", () => {
    expect(orderStatusLabel({ status: "REFUNDED", status_display: "Refunded" })).toBe("Refunded");
  });
});

describe("fmtDate (orders)", () => {
  it("follows the UI language with Latin digits, no English month in Arabic", async () => {
    expect(fmtDate("2026-01-15T10:00:00Z")).toBe("15 Jan 2026");
    await i18n.changeLanguage("ar");
    const ar = fmtDate("2026-01-15T10:00:00Z");
    expect(ar).toContain("يناير");
    expect(ar).toMatch(/15/);
    expect(ar).toMatch(/2026/);
    expect(ar).not.toMatch(/[A-Za-z٠-٩]/);
  });
});
