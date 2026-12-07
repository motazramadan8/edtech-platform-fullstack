import { describe, expect, it } from "vitest";
import { closesLine } from "./examRules";

const NOW = new Date(2026, 11, 7, 10, 0);

describe("exam closing line (design fix plan PR 11, #105 rules)", () => {
  it("nothing without a close date", () => {
    expect(closesLine(null, NOW, "en-GB")).toBeNull();
    expect(closesLine(undefined, NOW, "en-GB")).toBeNull();
    expect(closesLine("not a date", NOW, "en-GB")).toBeNull();
  });
  it("Latin digits in Arabic too", () => {
    expect(closesLine(new Date(2026, 11, 10, 20, 0).toISOString(), NOW, "ar-EG")?.date).toMatch(/10/);
  });
  it("today, a later day, or already closed", () => {
    expect(closesLine(new Date(2026, 11, 7, 20, 0).toISOString(), NOW, "en-GB")).toMatchObject({ key: "quiz.closesToday", time: "20:00" });
    expect(closesLine(new Date(2026, 11, 10, 23, 59).toISOString(), NOW, "en-GB")).toMatchObject({ key: "quiz.closesOn", date: "Thursday 10 December", time: "23:59" });
    expect(closesLine(new Date(2026, 11, 6, 20, 0).toISOString(), NOW, "en-GB")?.key).toBe("quiz.closedOn");
  });
});
