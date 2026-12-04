import { describe, expect, it } from "vitest";
import { fmtTime, parseTime } from "./time";

describe("studio time", () => {
  it("formats", () => {
    expect(fmtTime(0)).toBe("0:00");
    expect(fmtTime(83.9)).toBe("1:23");
    expect(fmtTime(3723)).toBe("1:02:03");
  });
  it("parses minute:second and refuses junk", () => {
    expect(parseTime("1:23")).toBe(83);
    expect(parseTime("83")).toBe(83);
    expect(parseTime("1:02:03")).toBe(3723);
    expect(parseTime("1:75")).toBeNull();
    expect(parseTime("a")).toBeNull();
    expect(parseTime("")).toBeNull();
    expect(parseTime("-5")).toBeNull();
  });
});
