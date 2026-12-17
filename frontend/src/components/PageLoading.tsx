import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ErrorBoundary from '@/components/ErrorBoundary'
import type { ReactNode } from 'react'

/** Shown while a lazy page chunk loads (router/index.tsx): the same spinner AuthGuard shows while /me loads. */
export function PageLoading() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center" aria-busy="true">
      <Loader2 className="h-6 w-6 animate-spin text-astral" />
    </div>
  )
}

/** A page chunk failed to load and the one stale-chunk reload (lib/chunkReload.ts) did not help: offer a retry. */
export function PageLoadFailed() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-foreground">{t('errors.pageLoadFailed')}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
      >
        {t('common.retry')}
      </button>
    </div>
  )
}

/** The error boundary around the lazy pages (router/index.tsx): a chunk that cannot load shows PageLoadFailed. */
export function LazyPages({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={<PageLoadFailed />}>{children}</ErrorBoundary>
}
