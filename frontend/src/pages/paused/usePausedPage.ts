/**
 * What both looks of the paused page share: the brand name and the one action, "Sign out".
 *
 * - The brand name comes from /api/client-config/ (always answered while paused), else from the client's brand file.
 * - "Sign out" shows only while a session is held. The access token may be gone (a reload keeps only the refresh
 *   token) or expired (the page stays open), so a fresh one is always fetched first: token refresh and logout stay
 *   open while paused (backend core.suspension ALWAYS). The refresh token is then revoked, the session cleared, and
 *   the page reloads onto itself (no /login: every route shows this page while paused).
 */
import { useState } from 'react'
import { BRAND } from '@client/brand'
import { useClientConfigQuery } from '@/services/configApi'
import { useAppSelector } from '@/store/hooks'
import { logout } from '@/lib/session'
import { deviceFields } from '@/lib/device'
import { COOKIE_INIT, hasSession, inCookieMode, storedRefresh, storeRefresh } from '@/lib/authSession'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

/**
 * A fresh access token for the logout call, or null (then the session is only cleared here). Both refresh-token
 * modes (lib/authSession.ts, SEC-6): the body token from localStorage, or the API's httpOnly cookie.
 */
async function freshAccessToken(): Promise<string | null> {
  const refresh = storedRefresh()
  const cookie = inCookieMode()
  if (!refresh && !cookie) return null
  try {
    const res = await fetch(`${API_URL}/api/auth/token/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? COOKIE_INIT.headers : {}) },
      body: JSON.stringify({ ...(refresh ? { refresh } : {}), ...deviceFields() }),
      ...(cookie ? { credentials: COOKIE_INIT.credentials } : {}),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { access?: string; refresh?: string; refresh_in_cookie?: boolean }
    storeRefresh(data) // rotation: logout revokes the new one
    return data.access ?? null
  } catch {
    return null
  }
}

export function usePausedPage(reload: () => void = () => window.location.reload()) {
  const { data: config } = useClientConfigQuery()
  const token = useAppSelector((s) => s.auth.token)
  const [signingOut, setSigningOut] = useState(false)
  const brand = config?.brand_name || `${BRAND.name.primary} ${BRAND.name.accent}`
  const signedIn = hasSession()

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    // Always a fresh access token first: the one in memory may have expired while the page stayed open (30 min),
    // and logout then would get a 401 and the refresh token would stay valid on the server. The in-memory token is
    // only the fallback when the refresh itself fails.
    const access = (await freshAccessToken()) ?? token
    await logout(access, reload)
  }

  return { brand, signedIn, signingOut, signOut }
}
