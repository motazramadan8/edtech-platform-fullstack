import { baseApi } from './baseApi'

/**
 * GET /api/features/: the sorted list of features the control plane switched on for this server, nothing else
 * (backend/core/views.py). Read it with useFeature() / <FeatureRoute> / <FeatureGate>, never directly.
 */
export const featuresApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    features: builder.query<unknown, void>({
      query: () => '/api/features/',
      keepUnusedDataFor: 60,
    }),
  }),
})

export const { useFeaturesQuery } = featuresApi
