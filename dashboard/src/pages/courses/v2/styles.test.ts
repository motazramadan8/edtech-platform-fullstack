import { describe, expect, it } from "vitest";
import { clock, fileSize, rowKindLabel } from "./styles";

describe("course builder row details (design fix plan PR 14)", () => {
  it("lengths as the player shows them", () => {
    expect([clock(0), clock(65), clock(1085), clock(3725)]).toEqual(["0:00", "1:05", "18:05", "1:02:05"]);
  });
  it("file sizes", () => {
    expect([fileSize(500), fileSize(300_000), fileSize(2_400_000)]).toEqual(["1 KB", "293 KB", "2.3 MB"]);
  });
  it("kind labels: video, quiz vs exam, PDF; the plain kind otherwise", () => {
    expect(rowKindLabel("lecture", { video_source: "UPLOAD" })).toBe("Video");
    expect(rowKindLabel("lecture", { video_source: "NONE" })).toBe("Lecture");
    expect(rowKindLabel("assessment", { assessment_type: "QUIZ" })).toBe("Quiz");
    expect(rowKindLabel("assessment", { assessment_type: "EXAM" })).toBe("Exam");
    expect(rowKindLabel("document", { content_type: "application/pdf" })).toBe("PDF file");
    expect(rowKindLabel("document", { content_type: "image/png" })).toBe("File");
  });
});
