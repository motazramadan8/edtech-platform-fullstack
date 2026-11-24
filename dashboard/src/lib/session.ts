/**
 * Ending a staff session cleanly.
 *
 * Logging out used to clear the tokens and client-side navigate to /login, but the RTK Query
 * cache (staff profile + permissions, students, orders…) stayed in memory — the next staff
 * user signing in on the same browser could see the previous user's data and permissions
 * until a reload. Every session end now does a full-page navigation to /login so the store,
 * the API cache and every mounted page start from scratch.
 */
const LOGIN_URL = `${import.meta.env.BASE_URL}login`;
const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";
const SESSION_KEYS = ["dashboard_access", "dashboard_refresh"] as const;

export function clearStoredSession() {
  for (const key of SESSION_KEYS) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
}

export function hardRedirectToLogin() {
  if (window.location.pathname === new URL(LOGIN_URL, window.location.origin).pathname) return;
  window.location.replace(LOGIN_URL);
}

/** Revoke the refresh token (best effort), clear the stored session and reload into /login. */
export async function endSession(refreshToken: string | null) {
  if (refreshToken) {
    try {
      await fetch(`${API_URL}/api/auth/logout/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: refreshToken }),
        keepalive: true,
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
      if (!localStorage.getItem("dashboard_refresh")) hardRedirectToLogin();
      return;
    }
    if (e.key !== "dashboard_refresh") return;
    if (e.oldValue && !e.newValue) hardRedirectToLogin();
    // A login from a logged-out state: pick up the new session.
    else if (!e.oldValue && e.newValue) window.location.reload();
  }
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
