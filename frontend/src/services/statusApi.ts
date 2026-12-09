import { baseApi } from './baseApi'

/**
 * GET /api/status/ (backend core.views.service_status): `{suspended}` and nothing else. Public, never cached by the
 * server (`no-store`) and never kept here: every read asks again. The paused page (components/SuspensionGate.tsx)
 * reads it at start and every STATUS_POLL_MS while the app is open (docs: wt/design-notes P2 §3.1).
 */
export interface ServiceStatus {
  suspended: boolean
}

/** At most one status request per minute while the app is open. */
export const STATUS_POLL_MS = 60_000
/** A status request that hangs must not hold anything: the app renders normally meanwhile (fail open). */
export const STATUS_TIMEOUT_MS = 10_000

export const statusApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    serviceStatus: builder.query<ServiceStatus, void>({
      query: () => ({ url: '/api/status/', timeout: STATUS_TIMEOUT_MS }),
      keepUnusedDataFor: 0,
    }),
  }),
})

export const { useServiceStatusQuery } = statusApi
