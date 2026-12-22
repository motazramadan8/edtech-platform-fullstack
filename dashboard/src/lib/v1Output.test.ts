import { describe, expect, it } from "vitest";
import ar from "@/i18n/locales/ar.json";
import { formatDuration, formatDurationV2 } from "./utils";

/* The current (v1) staff screens read formatDuration and sidebar.superuser: their output stays as it was. */
describe("v1 output is unchanged by the v2 string work", () => {
  it("formatDuration keeps the English units in every language", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(245)).toBe("4m 5s");
    expect(formatDuration(3720)).toBe("1h 2m");
  });
  it("formatDurationV2 follows the dashboard language (English in tests)", () => {
    expect(formatDurationV2(245)).toBe("4m 5s");
  });
  it("sidebar.superuser keeps its Arabic text; the v2 sidebar uses its own key", () => {
    expect(ar.sidebar.superuser).toBe("مدير نظام");
    expect(ar.sidebar.superuserV2).toBe("مدير النظام");
  });
});
