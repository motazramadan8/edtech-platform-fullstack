/**
 * Staff dashboard: which screens draw the page, from the `staff_ui_v2` server flag (docs/design/redesign.md
 * §3.2, §6.2). Chosen once, in StaffUiVersionProvider above the shell; screens read useStaffUiVersion().
 *
 * - Until /api/client-config/ answers: 'loading'. If it fails: 'v1' (the default), never an endless spinner.
 * - While the lecture studio, the course builder or the sign-in page is open, the value is held: a flag change never
 *   swaps the screen under unsaved work (or under a typed password: signing in resets the API cache, so the config is
 *   fetched again there). The new value applies on the next route that is none of them.
 * - The redesigned staff screens are light by default; dark is the staff member's choice, remembered here.
 */
import { createContext, useContext } from 'react'
import { isFlagOn } from '@/lib/flags'

export type UiVersion = 'loading' | 'v1' | 'v2'
export type StaffTheme = 'light' | 'dark'

const HOLD_ROUTES = [
  /^\/studio\/lectures\/[^/]+\/?$/,
  /^\/courses\/[^/]+\/?$/, // the course builder (courses/:courseId); not the list, not /legacy
  /^\/login\/?$/,
]

export function isHoldRoute(pathname: string): boolean {
  return HOLD_ROUTES.some((r) => r.test(pathname))
}

export function liveVersion(state: { isError: boolean; isSuccess: boolean; flags?: Parameters<typeof isFlagOn>[0] }): UiVersion {
  if (state.isError) return 'v1'
  if (!state.isSuccess) return 'loading'
  return isFlagOn(state.flags, 'staff_ui_v2') ? 'v2' : 'v1'
}

/**
 * A settled value never goes back to 'loading': a failed config is fetched again when a new screen subscribes,
 * and the screen must not turn into the loading line while that retry runs.
 */
export function nextHeld(held: UiVersion, live: UiVersion, pathname: string): UiVersion {
  if (held === live) return held
  if (held === 'loading') return live
  if (live === 'loading') return held
  return isHoldRoute(pathname) ? held : live
}

export const THEME_KEY = 'staffTheme'

/**
 * The last settled screen set on this browser, used only to colour the loading line before the config answers: a
 * staff member on the redesign sees their own page colour instead of a dark flash. With staff_ui_v2 off it stays
 * 'v1' (or unset) and the loading line is exactly the current one.
 */
export const LAST_VERSION_KEY = 'staffUiLast'

export function lastVersion(): 'v1' | 'v2' {
  try {
    return localStorage.getItem(LAST_VERSION_KEY) === 'v2' ? 'v2' : 'v1'
  } catch {
    return 'v1'
  }
}

export function rememberVersion(version: UiVersion): void {
  if (version === 'loading') return
  try { localStorage.setItem(LAST_VERSION_KEY, version) } catch { /* storage unavailable */ }
}

export function savedTheme(): StaffTheme {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export interface StaffUi { version: UiVersion; theme: StaffTheme; toggleTheme: () => void }

export const StaffUiContext = createContext<StaffUi>({ version: 'v1', theme: 'light', toggleTheme: () => {} })

export function useStaffUiVersion(): UiVersion {
  return useContext(StaffUiContext).version
}

export function useStaffTheme(): Pick<StaffUi, 'theme' | 'toggleTheme'> {
  const { theme, toggleTheme } = useContext(StaffUiContext)
  return { theme, toggleTheme }
}
