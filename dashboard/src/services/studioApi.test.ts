import { describe, expect, it } from "vitest";
import { studioErrorMessage } from "./studioApi";

describe("studioErrorMessage", () => {
  const said = (data: unknown) => studioErrorMessage({ status: 400, data }, "fallback");
  it("prefers detail and never shows the machine code, whatever their order", () => {
    expect(said({ code: "answered_locked", detail: "Readable." })).toBe("Readable.");
    expect(said({ detail: "Readable.", code: "answered_locked" })).toBe("Readable.");
    expect(said({ code: "blank_answer", text_answer: "Write something." })).toBe("Write something.");
    expect(said({ code: "x" })).toBe("fallback");
  });
  it("still reads nested field errors", () => {
    expect(said({ chapters: { 2: ["Too long."] } })).toBe("Too long.");
    expect(said({ title: ["One.", "Two."] })).toBe("One. Two.");
    expect(said(undefined)).toBe("fallback");
  });
});
