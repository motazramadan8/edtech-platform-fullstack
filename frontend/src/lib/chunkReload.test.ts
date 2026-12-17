import { describe, expect, it } from "vitest";
import { RELOAD_KEY, RELOAD_WINDOW_MS, shouldReloadForChunk } from "./chunkReload";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe("shouldReloadForChunk", () => {
  it("reloads on the first stale-chunk error and records the time", () => {
    const s = memoryStorage();
    expect(shouldReloadForChunk(s, 1_000_000)).toBe(true);
    expect(s.data.get(RELOAD_KEY)).toBe("1000000");
  });

  it("never reloads twice within the window, so an outage cannot loop", () => {
    const s = memoryStorage();
    expect(shouldReloadForChunk(s, 1_000_000)).toBe(true);
    expect(shouldReloadForChunk(s, 1_000_000 + RELOAD_WINDOW_MS - 1)).toBe(false);
    expect(shouldReloadForChunk(s, 1_000_000 + RELOAD_WINDOW_MS)).toBe(true);
  });
});
