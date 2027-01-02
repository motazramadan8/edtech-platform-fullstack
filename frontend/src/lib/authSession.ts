/**
 * Where the refresh token lives (SEC-6, docs/design/refresh-token-cookie.md).
 *
 * Today's servers answer the refresh token in the body and the app keeps it in localStorage ('refreshToken').
 * A server with AUTH_REFRESH_COOKIE on says so in /api/client-config/ (`auth_refresh_cookie: true`); the app then
 * names itself on /api/auth/* (X-Auth-App) with credentials, the server keeps the token in an httpOnly cookie that
 * no script can read, and the app only remembers the non-secret marker 'authSession' = 'cookie'.
 *
 * No imports but lib/device.ts: baseApi, the config query, the guards and session.ts all use it.
 */
import { ensureDeviceId } from './device'

export const REFRESH_KEY = 'refreshToken'
export const MARKER_KEY = 'authSession'
export const AUTH_APP = 'student'

let serverUsesCookie = false

/** Called with every /api/client-config/ answer. */
export function rememberServerAuthMode(cookie: boolean) {
  serverUsesCookie = cookie
}

function get(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

/** The stored body token (today's servers), or null. */
export function storedRefresh(): string | null {
  return get(REFRESH_KEY)
}

/** This browser holds its session in the API's cookie. */
export function inCookieMode(): boolean {
  return get(MARKER_KEY) === 'cookie'
}

/** Signed in, in either mode. Replaces every `!!localStorage.getItem('refreshToken')`. */
export function hasSession(): boolean {
  return !!storedRefresh() || inCookieMode()
}

/** Login, refresh and change-password answers: keep the token, or only the marker when the server kept it. */
export function storeRefresh(data: { refresh?: string; refresh_in_cookie?: boolean; device_id_wanted?: boolean } | undefined) {
  if (data?.device_id_wanted) ensureDeviceId()   // sent with the next refresh (docs/DEVICE_LIMIT.md)
  try {
    if (data?.refresh_in_cookie) {
      localStorage.removeItem(REFRESH_KEY)
      localStorage.setItem(MARKER_KEY, 'cookie')
    } else if (data?.refresh) {
      localStorage.setItem(REFRESH_KEY, data.refresh)
      localStorage.removeItem(MARKER_KEY)
    }
  } catch { /* storage unavailable */ }
}

/** Should this /api/auth/* request name the app and carry credentials? */
export function wantsCookie(url: string): boolean {
  return url.includes('/api/auth/') && (serverUsesCookie || inCookieMode())
}

/** fetch options for a cookie-mode /api/auth/* request. */
export const COOKIE_INIT = { credentials: 'include' as RequestCredentials, headers: { 'X-Auth-App': AUTH_APP } }

/** Did the server refuse the refresh token (4xx)? Then the session is over. No connection, a server error, "timeout" or "too
 *  many requests" says nothing about the session: the student or staff member stays signed in and the call can be made again. */
export function refreshRefused(error: { status: unknown; originalStatus?: number } | undefined): boolean {
  const status = typeof error?.status === 'number' ? error.status : error?.originalStatus
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429
}

const LOCK_WAIT_MS = 10_000

/** One tab at a time renews the token: it works once, so a second tab must start only after the first one stored the new one
 *  (or the browser has the new cookie). Without the browser's lock (plain http, old browsers) or when another tab holds it
 *  too long, it runs at once, as before. */
export async function oneTabAtATime<T>(renew: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return renew()
  let running: Promise<T> | undefined
  try {
    await locks.request('token-refresh', { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => (running = renew()))
  } catch { /* not given in time */ }
  return running ?? renew()
}
