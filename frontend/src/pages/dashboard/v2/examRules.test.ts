import { describe, expect, it } from "vitest";
import { closesLine, lastResultView } from "./examRules";

// Instants in UTC; Africa/Cairo is UTC+2 in December. NOW = 7 Dec 2026, 10:00 in Cairo.
const NOW = new Date("2026-12-07T08:00:00Z");

describe("exam closing line (design fix plan PR 11, #105 rules), in Africa/Cairo time", () => {
  it("nothing without a close date", () => {
    expect(closesLine(null, NOW, "en-GB")).toBeNull();
    expect(closesLine(undefined, NOW, "en-GB")).toBeNull();
    expect(closesLine("not a date", NOW, "en-GB")).toBeNull();
  });
  it("Latin digits in Arabic too", () => {
    expect(closesLine("2026-12-10T18:00:00Z", NOW, "ar-EG")?.date).toMatch(/10/);
  });
  it("today, a later day, or already closed", () => {
    expect(closesLine("2026-12-07T18:00:00Z", NOW, "en-GB")).toMatchObject({ key: "quiz.closesToday", time: "20:00" });
    expect(closesLine("2026-12-10T21:59:00Z", NOW, "en-GB")).toMatchObject({ key: "quiz.closesOn", date: "Thursday 10 December", time: "23:59" });
    expect(closesLine("2026-12-06T18:00:00Z", NOW, "en-GB")?.key).toBe("quiz.closedOn");
  });
  it("the day and time are Cairo's, whatever the device's time zone (Supervisor 22:35)", () => {
    // 22:30 UTC on 7 Dec is 00:30 on 8 Dec in Cairo: tomorrow there, even where the device still says the 7th
    expect(closesLine("2026-12-07T22:30:00Z", NOW, "en-GB")).toMatchObject({ key: "quiz.closesOn", date: "Tuesday 8 December", time: "0:30" });
  });
});

describe("lastResultView total", () => {
  const base = { grade_pct: 71.4, marks_awarded: "5.00", gradable_marks: "5.00", total_marks: "7.00",
    submitted_at: "2026-12-01T10:00:00Z", pending_count: 0 };

  it("is all the marks once the teacher has reviewed", () => {
    expect(lastResultView({ ...base, review_status: "REVIEWED" }).total).toBe(7);
  });

  it("is the auto-graded marks before that", () => {
    expect(lastResultView({ ...base, review_status: "PENDING", pending_count: 1 }).total).toBe(5);
  });
});
