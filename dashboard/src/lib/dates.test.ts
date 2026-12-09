/**
 * One date format for the whole staff dashboard (lib/dates.ts): the UI language's month names, Latin digits in both
 * languages (the staff numbers rule), and the old English output unchanged.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { formatDate } from "./dates";
import { formatDate as academicDate } from "./academic";
import { formatDate as listDate } from "./utils";
import { fmt as staffLastLogin } from "@/pages/staff/useStaffPage";

const ISO = "2026-01-05T10:00:00Z";
const LATIN_LETTER = /[A-Za-z]/;
const ARABIC_INDIC = /[٠-٩۰-۹]/;

afterEach(async () => { await i18n.changeLanguage("en"); });

describe("formatDate in English", () => {
  it("keeps the old en-GB formats", () => {
    expect(formatDate(ISO)).toBe("5 Jan 2026");
    expect(formatDate(ISO, { padDay: true })).toBe("05 Jan 2026");
    expect(formatDate(ISO, { year: false })).toBe("5 Jan");
    expect(formatDate(ISO, { time: true })).toMatch(/^5 Jan 2026, \d{2}:\d{2}$/);
  });

  it("matches what the old call sites printed", () => {
    const d = new Date(ISO);
    expect(listDate(ISO)).toBe(d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }));
    expect(academicDate(ISO, false)).toBe(d.toLocaleString("en-GB", { dateStyle: "medium" }));
    expect(academicDate(ISO)).toBe(d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }));
    expect(staffLastLogin(ISO)).toBe(d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }));
  });

  it("shows a dash for a missing or invalid date", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("")).toBe("—");
    expect(formatDate("not a date")).toBe("—");
  });
});

describe("formatDate in Arabic", () => {
  it("uses the Arabic month name with Latin digits and no Latin letters", async () => {
    await i18n.changeLanguage("ar");
    for (const out of [formatDate(ISO), formatDate(ISO, { padDay: true }), formatDate(ISO, { time: true }),
      listDate(ISO), academicDate(ISO), staffLastLogin(ISO)]) {
      expect(out).toContain("يناير");
      expect(out).toMatch(/2026/);
      expect(out).not.toMatch(LATIN_LETTER);
      expect(out).not.toMatch(ARABIC_INDIC);
    }
    expect(formatDate(ISO)).toBe("5 يناير 2026");
    expect(formatDate(ISO, { padDay: true })).toBe("05 يناير 2026");
  });

  it("drops the year when asked, in both languages", async () => {
    expect(academicDate(ISO, false, false)).toBe("5 Jan");
    await i18n.changeLanguage("ar");
    const ar = formatDate(ISO, { year: false });
    expect(ar).toBe("5 يناير");
    expect(academicDate(ISO, false, false)).toBe(ar);
    expect(ar).not.toMatch(/2026/);
  });

  it("adds the time with Latin digits", async () => {
    await i18n.changeLanguage("ar");
    expect(formatDate(ISO, { time: true })).toMatch(/^5 يناير 2026، \d{2}:\d{2} [صم]$/);
  });
});
