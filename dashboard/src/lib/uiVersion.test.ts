import { afterEach, describe, expect, it } from "vitest";
import { isHoldRoute, liveVersion, nextHeld, savedTheme, THEME_KEY } from "./uiVersion";

afterEach(() => localStorage.removeItem(THEME_KEY));

describe("staff_ui_v2 switch", () => {
  it("waits for the config, falls back to v1 on failure, follows the flag (default off)", () => {
    expect(liveVersion({ isError: false, isSuccess: false })).toBe("loading");
    expect(liveVersion({ isError: true, isSuccess: false })).toBe("v1");
    expect(liveVersion({ isError: false, isSuccess: true, flags: {} })).toBe("v1");
    expect(liveVersion({ isError: false, isSuccess: true, flags: { staff_ui_v2: true } })).toBe("v2");
  });

  it("holds while the studio or the course builder is open", () => {
    expect(isHoldRoute("/studio/lectures/12")).toBe(true);
    expect(isHoldRoute("/studio/lectures/new")).toBe(true);
    expect(isHoldRoute("/courses/4")).toBe(true);
    for (const p of ["/", "/courses", "/courses/4/legacy", "/library", "/students"]) expect(isHoldRoute(p)).toBe(false);
    expect(nextHeld("v1", "v2", "/studio/lectures/12")).toBe("v1");
    expect(nextHeld("v2", "v1", "/courses/4")).toBe("v2");
    expect(nextHeld("loading", "v2", "/courses/4")).toBe("v2");
    expect(nextHeld("v1", "v2", "/library")).toBe("v2");
  });

  it("light by default, dark only by choice", () => {
    expect(savedTheme()).toBe("light");
    localStorage.setItem(THEME_KEY, "dark");
    expect(savedTheme()).toBe("dark");
    localStorage.setItem(THEME_KEY, "nonsense");
    expect(savedTheme()).toBe("light");
  });
});
