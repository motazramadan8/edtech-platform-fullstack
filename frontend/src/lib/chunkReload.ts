/**
 * Pages are lazy chunks (router/index.tsx). A deploy replaces the hashed chunk files, so a tab opened before it asks
 * for a chunk that no longer exists (nginx answers 404 under /assets/). Vite then fires `vite:preloadError`.
 * Reload once to fetch the new build; never twice within RELOAD_WINDOW_MS, so a real outage cannot loop.
 */
export const RELOAD_KEY = "chunkReloadAt";
export const RELOAD_WINDOW_MS = 10_000;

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
      return; // no sessionStorage (privacy mode): let the error surface rather than risk a loop
    }
    // No preventDefault: the failed import still rejects, so the page's error boundary shows (briefly) instead of
    // React failing on an undefined module, and the reload replaces it with the new build.
    win.location.reload();
  });
}
