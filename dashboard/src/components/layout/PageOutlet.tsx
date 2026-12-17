import { Component, Suspense, type ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { t } from "@/i18n";
import { isChunkLoadError } from "@/lib/chunkReload";

/** While a page's chunk loads (its first visit only): one quiet line in the shell's own colours. */
export function PageLoading() {
  return <div role="status" aria-live="polite" style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>{t("pageOutlet.loading")}</div>;
}

export function PageLoadFailed() {
  return (
    <div role="alert" style={{ padding: 24, fontSize: 13 }}>
      <p>{t("pageOutlet.loadFailed")}</p>
      <button className="btn-secondary" style={{ marginTop: 12 }} onClick={() => window.location.reload()}>{t("appLayout.retry")}</button>
    </div>
  );
}

/** Catches only a page chunk that failed to load; every other error goes on to the router as before. */
export class ChunkBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    if (!isChunkLoadError(error)) throw error;
    return { failed: true };
  }
  render() {
    return this.state.failed ? <PageLoadFailed /> : this.props.children;
  }
}

/** The shells' <Outlet />: pages are split per route (router/index.tsx), so the sidebar stays while one loads. */
export function PageOutlet() {
  const { pathname } = useLocation();
  return (
    <ChunkBoundary key={pathname}>
      <Suspense fallback={<PageLoading />}><Outlet /></Suspense>
    </ChunkBoundary>
  );
}
