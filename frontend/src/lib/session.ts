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

/** localStorage keys that belong to the signed-in user (theme and other UI prefs are kept). */
export const SESSION_KEYS = ['refreshToken', 'pendingApproval', 'userType', 'sessionUserId'] as const

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'
const LOGIN_PATH = '/login'

export function clearLocalSession() {
  for (const key of SESSION_KEYS) {
    try { localStorage.removeItem(key) } catch { /* storage unavailable */ }
  }
  clearExamDrafts() // the saved answers of any open exam (lib/examDraft.ts) belong to this user too
  try { sessionStorage.clear() } catch { /* storage unavailable */ }
}

/** Full navigation (not router.push): guarantees no stale user data survives in memory. */
export function hardRedirectToLogin() {
  window.location.replace(LOGIN_PATH)
}

/**
 * Sign out: revoke the refresh token server-side, clear the local session and reload into /login.
 * `accessToken` is the in-memory JWT (the logout endpoint requires authentication).
 */
export async function logout(accessToken: string | null) {
  const refresh = localStorage.getItem('refreshToken')
  try { getTracker()?.stop() } catch { /* tracker not running */ }
  if (refresh && accessToken) {
    try {
      await fetch(`${API_URL}/api/auth/logout/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ refresh }),
        keepalive: true,
      })
    } catch { /* offline — the local session is still cleared below */ }
  }
  clearLocalSession()
  hardRedirectToLogin()
}

/**
 * Keep other open tabs in sync: when this browser logs out (refresh token removed) they go to
 * /login; when a different user logs in (`sessionUserId` changes) they reload. The refresh token
 * itself rotates on every refresh, so its value is not compared. Returns an unsubscribe function.
 */
export function watchSessionAcrossTabs(): () => void {
  function onStorage(e: StorageEvent) {
    if (e.key === null) { // localStorage.clear() in another tab
      if (!localStorage.getItem('refreshToken')) hardRedirectToLogin()
      return
    }
    if (e.key === 'refreshToken' && e.oldValue && !e.newValue) hardRedirectToLogin()
    else if (e.key === 'sessionUserId' && e.newValue && e.oldValue !== e.newValue) window.location.reload()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
