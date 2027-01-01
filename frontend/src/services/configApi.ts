import { baseApi } from './baseApi'
import type { FlagName } from '@/lib/flags.gen'
import { rememberServerAuthMode } from '@/lib/authSession'

/** GET /api/client-config/: public, non-secret runtime settings of this server (backend/core/views.py). */
export interface ClientConfig {
  slug: string
  brand_name: string
  legal_name: string
  currency: string
  phone_country: string
  /** Feature flags for the frontends (backend/core/flags.py). Read them with useFlag(), never directly. */
  flags: Partial<Record<FlagName, boolean>>
  /** SEC-6: present (true) only while the server keeps refresh tokens in an httpOnly cookie. */
  auth_refresh_cookie?: boolean
  /** The "Powered by Khatwa" switch: false hides the signature. Absent (an older server) means shown. */
  powered_by_khatwa?: boolean
  /** Contact details set on this server; they win over the built-in ones. Read them with useContact(), never directly. */
  contact?: Partial<Record<'phone' | 'email' | 'address' | 'address_en' | 'whatsapp', string>>
}

/**
 * The ui_v2 switch waits on this answer (docs/design/redesign.md §6.2), so it must never hang: three tries, each with
 * its own limit and a short wait before the next one, about 20 s in all. If all fail the query errors and the app uses the
 * registry defaults (lib/flags.gen.ts): ui_v2 off (the current screens), content_protection and block_devtools on.
 */
export const CONFIG_TIMEOUTS_MS = [10_000, 5_000, 4_000]
export const CONFIG_WAITS_MS = [300, 700]   // before the second and the third try

export const configApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    clientConfig: builder.query<ClientConfig, void>({
      async queryFn(_arg, _api, _extra, baseQuery) {
        let result = await baseQuery({ url: '/api/client-config/', timeout: CONFIG_TIMEOUTS_MS[0] })
        for (let tried = 1; result.error && tried < CONFIG_TIMEOUTS_MS.length; tried++) {
          await new Promise((resolve) => setTimeout(resolve, CONFIG_WAITS_MS[tried - 1]))
          result = await baseQuery({ url: '/api/client-config/', timeout: CONFIG_TIMEOUTS_MS[tried] })
        }
        if (result.error) return { error: result.error }
        const data = result.data as ClientConfig
        rememberServerAuthMode(data.auth_refresh_cookie === true)
        return { data }
      },
      keepUnusedDataFor: 3600,
    }),
  }),
})

export const { useClientConfigQuery } = configApi
