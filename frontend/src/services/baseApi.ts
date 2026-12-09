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

const rawBaseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000',
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.token
    if (token) headers.set('Authorization', `Bearer ${token}`)
    headers.set('Accept-Language', currentLanguage()) // server messages follow the UI language
    return headers
  },
})

// Prevents multiple simultaneous refresh calls
let refreshPromise: Promise<void> | null = null

const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 401) {
    if (!refreshPromise) {
      refreshPromise = (async () => {
        const refreshToken = localStorage.getItem('refreshToken')
        if (!refreshToken) {
          api.dispatch(clearCredentials())
          return
        }
        const refreshResult = await rawBaseQuery(
          { url: '/api/auth/token/refresh/', method: 'POST', body: { refresh: refreshToken } },
          api,
          extraOptions,
        )
        if (refreshResult.data) {
          const data = refreshResult.data as { access: string; refresh?: string }
          api.dispatch(setCredentials({ token: data.access }))
          if (data.refresh) localStorage.setItem('refreshToken', data.refresh)
        } else {
          // The session is over (refresh token expired or revoked, e.g. logged out elsewhere):
          // clear everything and reload into /login rather than keep showing the old user's data.
          api.dispatch(clearCredentials())
          clearLocalSession()
          if (window.location.pathname !== '/login') hardRedirectToLogin()
        }
      })()
    }

    await refreshPromise
    refreshPromise = null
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
  tagTypes: ['Me', 'Course', 'CourseModule', 'Cart', 'Order', 'Enrollment'],
  endpoints: () => ({}),
})
