// A deploy replaces the hashed page chunks: a tab opened before it asks for a chunk that is gone. Vite fires
// `vite:preloadError` then; reload once (a fresh index.html names the new chunks), never in a loop.
export const RELOAD_KEY = "chunkReloadAt";
export const RELOAD_WINDOW_MS = 10_000;

/** True (and the time stored) unless a reload for a chunk already happened in the last RELOAD_WINDOW_MS. */
export function shouldReloadForChunk(storage: Pick<Storage, "getItem" | "setItem">, now: number): boolean {
  const last = Number(storage.getItem(RELOAD_KEY) ?? 0);
  if (now - last < RELOAD_WINDOW_MS) return false;
  storage.setItem(RELOAD_KEY, String(now));
  return true;
}

export function installChunkReload(win: Window = window): void {
  win.addEventListener("vite:preloadError", () => {
    try {
      if (!shouldReloadForChunk(win.sessionStorage, Date.now())) return;
    } catch {
      return; // storage unavailable: no reload rather than a possible loop
    }
    win.location.reload();
  });
}

/** A failed dynamic import (the browsers word it differently). Anything else is not ours to catch. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(message);
}
