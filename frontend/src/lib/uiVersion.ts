/**
 * Which screens draw the page: the current ones ('v1') or the redesign ('v2'), from the `ui_v2` server flag
 * (docs/design/redesign.md §6.2). Chosen ONCE, here, above the shell; the shell and every screen read
 * useUiVersion() and never the flag itself.
 *
 * - Until /api/client-config/ answers: 'loading' (the shell shows the same spinner AuthGuard shows).
 * - If the config request fails (three tries, about 20 s: services/configApi.ts): 'v1' (the flag's default),
 *   never an endless spinner.
 * - While a lecture or an exam is open the value is held: a flag change or a config reload never swaps the
 *   shell or the screen mid-lecture or mid-exam. The new value applies on the next route that is neither.
 *   One exception: a v1 that only stands in for a failed config gives way on an exam page until the student starts
 *   (useExamRunning), so a config that arrives late still brings the redesigned screens.
 */
import { createContext, useContext, useLayoutEffect } from 'react'
import { isFlagOn } from '@/lib/flags'

export type UiVersion = 'loading' | 'v1' | 'v2'

const EXAM_ROUTE = /^\/courses\/[^/]+\/assessments\/[^/]+\/?$/
const HOLD_ROUTES = [
  /^\/courses\/[^/]+\/lectures\/[^/]+\/?$/,
  EXAM_ROUTE,
]

/** Lecture and exam routes: the version is never swapped while one of them is open. */
export function isHoldRoute(pathname: string): boolean {
  return HOLD_ROUTES.some((r) => r.test(pathname))
}

/** The version the config asks for right now. */
export function liveVersion(state: { isError: boolean; isSuccess: boolean; flags?: Parameters<typeof isFlagOn>[0] }): UiVersion {
  if (state.isError) return 'v1'
  if (!state.isSuccess) return 'loading'
  return isFlagOn(state.flags, 'ui_v2') ? 'v2' : 'v1'
}

/**
 * The held value: it follows `live` except that, on a hold route, a settled value never changes, and a settled
 * value never goes back to 'loading' (a failed config is fetched again when a new screen subscribes; the screen
 * must not turn into the loading line while that retry runs).
 */
export function nextHeld(held: UiVersion, live: UiVersion, pathname: string, standIn = false): UiVersion {
  if (held === live) return held
  if (held === 'loading') return live
  if (live === 'loading') return held
  if (standIn && EXAM_ROUTE.test(pathname)) return live
  return isHoldRoute(pathname) ? held : live
}

export const UiVersionContext = createContext<UiVersion>('v1')

export function useUiVersion(): UiVersion {
  return useContext(UiVersionContext)
}

/** The exam page tells the provider while a sitting (or its result) is on screen: then nothing swaps the screens. */
export const ExamRunningContext = createContext<(running: boolean) => void>(() => {})

export function useExamRunning(running: boolean) {
  const tell = useContext(ExamRunningContext)
  useLayoutEffect(() => {
    tell(running)
    return () => tell(false)
  }, [tell, running])
}
