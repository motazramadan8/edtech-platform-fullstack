import { expect, it } from "vitest";
import { contrastRatio, over, parseCssColor } from "./contrast";

it("parses the colour forms getComputedStyle returns", () => {
  expect(parseCssColor("rgb(255, 0, 0)")).toEqual([1, 0, 0, 1]);
  expect(parseCssColor("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5]);
  expect(parseCssColor("rgb(0 0 0 / 50%)")).toEqual([0, 0, 0, 0.5]);
  expect(parseCssColor("color(srgb 0.5 0.25 1)")).toEqual([0.5, 0.25, 1, 1]);
  expect(parseCssColor("color(srgb 1 1 1 / 0.2)")).toEqual([1, 1, 1, 0.2]);
  expect(parseCssColor("transparent")).toBeNull();
});

it("measures WCAG contrast", () => {
  expect(contrastRatio([0, 0, 0, 1], [1, 1, 1, 1])).toBeCloseTo(21, 5);
  expect(contrastRatio([1, 1, 1, 1], [1, 1, 1, 1])).toBeCloseTo(1, 5);
});

it("composites a translucent colour over an opaque one", () => {
  expect(over([1, 1, 1, 0.5], [0, 0, 0, 1])).toEqual([0.5, 0.5, 0.5, 1]);
});
