import { baseApi } from './baseApi'
import type { ParentDashboardResponse } from '@/types/api'

export const parentApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getParentDashboard: builder.query<ParentDashboardResponse, void>({
      query: () => '/api/parent/dashboard/',
    }),
  }),
})

export const { useGetParentDashboardQuery } = parentApi
