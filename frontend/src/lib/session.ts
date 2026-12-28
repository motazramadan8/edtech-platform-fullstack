/**
 * One place that ends a user session.
 *
 * Logging out used to only drop the tokens, so the RTK Query cache (profile, cart, courses,
 * orders…) and every mounted page kept showing the previous user's data until a manual
 * reload — and the next person to log in on the same browser could briefly see it.
 * `logout()` now: revokes the refresh token on the server (best effort), wipes every
 * session key, stops behaviour tracking, and does a full-page navigation to /login so all
 * in-memory state (Redux store, API cache, module-level singletons) starts from scratch.
 * Other open tabs follow along through the `storage` event (see `watchSessionAcrossTabs`).
 */
import { getTracker } from '@/lib/tracker'
import { clearExamDrafts } from '@/lib/examDraft'
import { clearSittingKeys } from '@/lib/sittingKey'
import { clearUnsent } from '@/lib/unsentExam'
import { COOKIE_INIT, hasSession, inCookieMode, MARKER_KEY, REFRESH_KEY, storedRefresh } from '@/lib/authSession'

/** localStorage keys that belong to the signed-in user (theme and other UI prefs are kept). */
export const SESSION_KEYS = [REFRESH_KEY, MARKER_KEY, 'pendingApproval', 'userType', 'sessionUserId'] as const

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'
const LOGIN_PATH = '/login'

export function clearLocalSession() {
  for (const key of SESSION_KEYS) {
    try { localStorage.removeItem(key) } catch { /* storage unavailable */ }
  }
  // Saved exam answers (lib/examDraft.ts) are NOT cleared here: this also runs on a forced sign-out (a failed token
  // refresh, e.g. a network blip mid-exam), and the student must get the answers back after signing in again.
  // Only an explicit logout clears them (owner decision, QUESTIONS §15). They are keyed by user, so the app never
  // restores them for another account; they do stay in this browser's storage (ids and typed text only) until that
  // user starts the exam again or anyone logs out explicitly.
  try { sessionStorage.clear() } catch { /* storage unavailable */ }
}

/** Full navigation (not router.push): guarantees no stale user data survives in memory. */
export function hardRedirectToLogin() {
  window.location.replace(LOGIN_PATH)
}

/**
 * Sign out (the user chose to): revoke the refresh token server-side, clear the local session and the saved
 * exam answers, and reload into /login. `accessToken` is the in-memory JWT (the logout endpoint requires
 * authentication). `redirect` exists for tests.
 */
export async function logout(accessToken: string | null, redirect: () => void = hardRedirectToLogin) {
  const refresh = storedRefresh()
  const cookie = inCookieMode()   // SEC-6: the token is in the API's httpOnly cookie; the server revokes and clears it
  try { getTracker()?.stop() } catch { /* tracker not running */ }
  if ((refresh && accessToken) || cookie) {
    try {
      await fetch(`${API_URL}/api/auth/logout/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          ...(cookie ? COOKIE_INIT.headers : {}),
        },
        body: JSON.stringify(refresh ? { refresh } : {}),
        keepalive: true,
        ...(cookie ? { credentials: COOKIE_INIT.credentials } : {}),
      })
    } catch { /* offline — the local session is still cleared below */ }
  }
  clearSittingKeys()
  clearUnsent()
  clearExamDrafts() // explicit logout only (see clearLocalSession)
  clearLocalSession()
  redirect()
}

/**
 * Keep other open tabs in sync: when this browser logs out (refresh token removed) they go to
 * /login; when a different user logs in (`sessionUserId` changes) they reload. The refresh token
 * itself rotates on every refresh, so its value is not compared. Returns an unsubscribe function.
 */
export function watchSessionAcrossTabs(): () => void {
  function onStorage(e: StorageEvent) {
    if (e.key === null) { // localStorage.clear() in another tab
      if (!hasSession()) hardRedirectToLogin()
      return
    }
    if ((e.key === REFRESH_KEY || e.key === MARKER_KEY) && e.oldValue && !e.newValue && !hasSession()) hardRedirectToLogin()
    else if (e.key === 'sessionUserId' && e.newValue && e.oldValue !== e.newValue) window.location.reload()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
