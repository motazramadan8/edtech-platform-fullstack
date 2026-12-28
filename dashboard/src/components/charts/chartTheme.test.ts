import { expect, it } from "vitest";
import { ltrRange } from "./chartTheme";

it("a score range is isolated left to right, so Arabic charts do not show 10–19 as 19–10", () => {
  expect(ltrRange("10–19")).toBe("\u206610–19\u2069");
});
