/**
 * "Service paused" (backend core.suspension; design: P2 §3.2). While paused, every route of the student app shows
 * the paused page (pages/paused/ServicePausedPage.tsx): the landing page, sign-in and the parent portal included.
 * Only the legal pages stay reachable (lib/suspension.ts OPEN_PATHS).
 *
 * - The state: GET /api/status/ at start and every STATUS_POLL_MS (services/statusApi.ts), and any 403
 *   `service_suspended` from any call (services/baseApi.ts). See store/suspensionSlice.ts.
 * - Fail open in the page, closed on the server: while the status is loading or if it fails, the app renders as
 *   usual; the server still refuses every call while paused, and the first refusal flips the page.
 * - Back from paused: a new status answer `false` reloads the page, so the app starts clean. A reload happens at
 *   most once per RELOAD_GAP_MS (sessionStorage), so a server that answers inconsistently (status false, calls
 *   refused) can never make the page reload in a loop.
 */
import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { STATUS_POLL_MS, useServiceStatusQuery } from '@/services/statusApi'
import { useAppSelector } from '@/store/hooks'
import { isOpenPath } from '@/lib/suspension'
import ServicePausedPage from '@/pages/paused/ServicePausedPage'

const RELOAD_GAP_MS = 55_000
const RELOAD_KEY = 'pausedReloadAt'

/** True (and remembered) if no reload happened in the last RELOAD_GAP_MS in this tab. */
function mayReloadNow(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Number.isFinite(last) && now - last >= 0 && now - last < RELOAD_GAP_MS) return false
    sessionStorage.setItem(RELOAD_KEY, String(now))
    return true
  } catch {
    return false // no storage: no automatic reload (the visitor can still reload by hand)
  }
}

const reloadPage = () => window.location.reload()

export function SuspensionGate({ children, reload = reloadPage }: {
  children: ReactNode
  /** for tests */
  reload?: () => void
}) {
  const { pathname } = useLocation()
  // No skipPollingIfUnfocused: the app never calls setupListeners, so RTK's "focused" stays as the tab was at load
  // and a tab opened in the background would never poll (the page would stay paused forever). 60 s is cheap.
  useServiceStatusQuery(undefined, { pollingInterval: STATUS_POLL_MS })
  const suspended = useAppSelector((s) => s.suspension.suspended)
  const resumeSignals = useAppSelector((s) => s.suspension.resumeSignals)

  useEffect(() => {
    if (resumeSignals > 0 && mayReloadNow()) reload()
  }, [resumeSignals, reload])

  if (!suspended || isOpenPath(pathname)) return <>{children}</>
  return <ServicePausedPage />
}
