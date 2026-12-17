import { describe, expect, it, vi } from "vitest";
import { installChunkReload, isChunkLoadError, RELOAD_KEY, RELOAD_WINDOW_MS, shouldReloadForChunk } from "./chunkReload";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("chunk reload", () => {
  it("reloads once, then not again inside the window, then again after it", () => {
    const s = memory();
    expect(shouldReloadForChunk(s, 100_000)).toBe(true);
    expect(s.getItem(RELOAD_KEY)).toBe("100000");
    expect(shouldReloadForChunk(s, 100_000 + RELOAD_WINDOW_MS - 1)).toBe(false);
    expect(shouldReloadForChunk(s, 100_000 + RELOAD_WINDOW_MS)).toBe(true);
  });

  it("vite:preloadError reloads the page, without preventDefault (the import still rejects)", () => {
    const reload = vi.fn(); const target = new EventTarget();
    const win = Object.assign(target, { sessionStorage: memory(), location: { reload } }) as unknown as Window;
    installChunkReload(win);
    const event = new Event("vite:preloadError", { cancelable: true });
    win.dispatchEvent(event);
    expect(reload).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
    win.dispatchEvent(new Event("vite:preloadError"));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("knows a failed dynamic import from any other error", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/x.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
});
