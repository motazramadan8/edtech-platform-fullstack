import { baseApi } from './baseApi'
import type { FlagName } from '@/lib/flags.gen'

/** GET /api/client-config/: public, non-secret runtime settings of this server (backend/core/views.py). */
export interface ClientConfig {
  slug: string
  brand_name: string
  legal_name: string
  currency: string
  phone_country: string
  /** Feature flags for the frontends (backend/core/flags.py). Read them with useFlag(), never directly. */
  flags: Partial<Record<FlagName, boolean>>
}

/**
 * The ui_v2 switch waits on this answer (docs/design/redesign.md §6.2), so it must never hang: each try gives up
 * after CONFIG_TIMEOUT_MS and a failed try is retried once. If both fail the query errors and the app uses the
 * registry defaults (lib/flags.gen.ts): ui_v2 off (the current screens), content_protection and block_devtools on.
 */
export const CONFIG_TIMEOUT_MS = 10_000
export const CONFIG_TRIES = 2

export const configApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    clientConfig: builder.query<ClientConfig, void>({
      async queryFn(_arg, _api, _extra, baseQuery) {
        let result = await baseQuery({ url: '/api/client-config/', timeout: CONFIG_TIMEOUT_MS })
        for (let tried = 1; result.error && tried < CONFIG_TRIES; tried++) {
          result = await baseQuery({ url: '/api/client-config/', timeout: CONFIG_TIMEOUT_MS })
        }
        return result.error ? { error: result.error } : { data: result.data as ClientConfig }
      },
      keepUnusedDataFor: 3600,
    }),
  }),
})

export const { useClientConfigQuery } = configApi
