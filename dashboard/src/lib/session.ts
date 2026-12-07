/**
 * Ending a staff session cleanly.
 *
 * Logging out used to clear the tokens and client-side navigate to /login, but the RTK Query
 * cache (staff profile + permissions, students, orders…) stayed in memory — the next staff
 * user signing in on the same browser could see the previous user's data and permissions
 * until a reload. Every session end now does a full-page navigation to /login so the store,
 * the API cache and every mounted page start from scratch.
 */
import { COOKIE_INIT, hasSession, inCookieMode, MARKER_KEY, REFRESH_KEY } from "@/lib/authSession";

const LOGIN_URL = `${import.meta.env.BASE_URL}login`;
const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";
const SESSION_KEYS = ["dashboard_access", REFRESH_KEY, MARKER_KEY] as const;

export function clearStoredSession() {
  for (const key of SESSION_KEYS) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
}

export function hardRedirectToLogin() {
  if (window.location.pathname === new URL(LOGIN_URL, window.location.origin).pathname) return;
  window.location.replace(LOGIN_URL);
}

/** Revoke the refresh token (best effort), clear the stored session and reload into /login. In SEC-6 cookie mode
 *  there is no token here: the API revokes the one in the staff app's httpOnly cookie and clears it. */
export async function endSession(refreshToken: string | null) {
  const cookie = inCookieMode();
  if (refreshToken || cookie) {
    try {
      await fetch(`${API_URL}/api/auth/logout/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(cookie ? COOKIE_INIT.headers : {}) },
        body: JSON.stringify(refreshToken ? { refresh: refreshToken } : {}),
        keepalive: true,
        ...(cookie ? { credentials: COOKIE_INIT.credentials } : {}),
      });
    } catch { /* offline — still clear locally */ }
  }
  clearStoredSession();
  window.location.replace(LOGIN_URL);
}

/** Another tab logged out → follow it; another tab logged in as someone else → reload. */
export function watchSessionAcrossTabs(): () => void {
  function onStorage(e: StorageEvent) {
    if (e.key === null) {
      if (!hasSession()) hardRedirectToLogin();
      return;
    }
    if (e.key !== REFRESH_KEY && e.key !== MARKER_KEY) return;
    if (e.oldValue && !e.newValue) { if (!hasSession()) hardRedirectToLogin(); }
    // A login from a logged-out state: pick up the new session.
    else if (!e.oldValue && e.newValue) window.location.reload();
  }
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
