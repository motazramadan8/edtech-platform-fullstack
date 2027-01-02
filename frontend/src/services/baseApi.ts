import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react'
import type { RootState } from '@/store'
import { setCredentials, clearCredentials } from '@/features/auth/authSlice'
import { clearLocalSession, hardRedirectToLogin } from '@/lib/session'
import { currentLanguage } from '@/i18n'
import { isServiceSuspendedError, serviceSuspended } from '@/lib/suspension'
import { deviceFields, rememberSignedOut, signedOutReason } from '@/lib/device'
import { AUTH_APP, inCookieMode, oneTabAtATime, refreshRefused, storedRefresh, storeRefresh, wantsCookie } from '@/lib/authSession'

const fetchQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000',
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.token
    if (token) headers.set('Authorization', `Bearer ${token}`)
    headers.set('Accept-Language', currentLanguage()) // server messages follow the UI language
    return headers
  },
})

// SEC-6: on a cookie-mode server, /api/auth/* requests name the app and carry credentials (lib/authSession.ts).
const rawBaseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = (args, api, extraOptions) => {
  const a: FetchArgs = typeof args === 'string' ? { url: args } : args
  if (!wantsCookie(a.url)) return fetchQuery(args, api, extraOptions)
  const headers = new Headers(a.headers as HeadersInit | undefined)
  headers.set('X-Auth-App', AUTH_APP)
  return fetchQuery({ ...a, credentials: 'include', headers }, api, extraOptions)
}

// Prevents multiple simultaneous refresh calls
// Resolves to the error of a refresh that did not get through (the session stays), else null.
let refreshPromise: Promise<FetchBaseQueryError | null> | null = null

const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 401) {
    if (!refreshPromise) {
      refreshPromise = oneTabAtATime(async () => {
        const refreshToken = storedRefresh()   // read inside the lock: another tab may have just stored a new one
        if (!refreshToken && !inCookieMode()) {
          api.dispatch(clearCredentials())
          return null
        }
        const renew = (token: string | null) => rawBaseQuery(
          // cookie mode: no body token, the browser sends the app's httpOnly cookie
          { url: '/api/auth/token/refresh/', method: 'POST', body: { ...(token ? { refresh: token } : {}), ...deviceFields() } },
          api,
          extraOptions,
        )
        let refreshResult = await renew(refreshToken)
        // Refused because another tab renewed it in the same moment (a token works once): use the one it stored.
        const newer = storedRefresh()
        if (refreshRefused(refreshResult.error) && newer && newer !== refreshToken) refreshResult = await renew(newer)
        if (refreshResult.data) {
          const data = refreshResult.data as { access: string; refresh?: string; refresh_in_cookie?: boolean; device_id_wanted?: boolean }
          api.dispatch(setCredentials({ token: data.access }))
          storeRefresh(data)
        } else if (!refreshRefused(refreshResult.error)) {
          return refreshResult.error ?? null
        } else {
          // The session is over (refresh token expired or revoked, e.g. logged out elsewhere):
          // clear everything and reload into /login rather than keep showing the old user's data.
          api.dispatch(clearCredentials())
          clearLocalSession()
          const reason = signedOutReason(refreshResult.error)
          if (reason) rememberSignedOut(reason)
          if (window.location.pathname !== '/login') hardRedirectToLogin()
        }
        return null
      })
    }

    const hiccup = await refreshPromise
    refreshPromise = null
    if (hiccup) return { error: hiccup }   // not the 401: the caller may try again
    result = await rawBaseQuery(args, api, extraOptions)
  }

  // The service is paused (backend core.suspension): every refused call shows the paused page
  // (store/suspensionSlice.ts, components/SuspensionGate.tsx). The error still goes back to the caller as before.
  if (isServiceSuspendedError(result.error)) api.dispatch(serviceSuspended())

  return result
}

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Me', 'Course', 'CourseModule', 'Cart', 'Order', 'Enrollment', 'Assessment'],
  endpoints: () => ({}),
})
