import { baseApi } from './baseApi'

export interface ProtectionStatus {
  enabled: boolean
  /** A download manager (IDM…) fetched this student's video outside the page recently. */
  download_tool: boolean
  detected_at?: string | null
  /** Seconds a detection keeps the student blocked. */
  retry_after?: number
}

export const protectionApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getProtectionStatus: build.query<ProtectionStatus, void>({
      query: () => '/api/tracking/protection/',
      keepUnusedDataFor: 0,
    }),
  }),
})

export const { useGetProtectionStatusQuery } = protectionApi
