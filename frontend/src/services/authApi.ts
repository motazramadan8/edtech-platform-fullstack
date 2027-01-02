import { baseApi } from './baseApi'
import { featuresApi } from './featuresApi'
import { deviceFields, ensureDeviceId } from '@/lib/device'
import { enabledFeatures } from '@/lib/features'
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import type { AccountProfile, AuthTokens, CurrentUser } from '@/types/api'

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation<AuthTokens, { phone_number: string; password: string }>({
      // With the feature `device_limit` on, the sign-in names this browser (docs/DEVICE_LIMIT.md); off, nothing is added.
      queryFn: async (credentials, { dispatch }, _extra, send) => {
        const features = await dispatch(featuresApi.endpoints.features.initiate(undefined, { subscribe: false }))
        if (enabledFeatures(features.data).has('device_limit')) ensureDeviceId()
        const answer = await send({ url: '/api/auth/login/', method: 'POST', body: { ...credentials, ...deviceFields() } })
        return answer.error ? { error: answer.error as FetchBaseQueryError } : { data: answer.data as AuthTokens }
      },
      invalidatesTags: ['Me'],
    }),

    me: builder.query<CurrentUser, void>({
      query: () => '/api/auth/me/',
      providesTags: ['Me'],
    }),

    logout: builder.mutation<{ detail: string }, { refresh: string }>({
      query: (body) => ({
        url: '/api/auth/logout/',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Me'],
    }),

    profile: builder.query<AccountProfile, void>({
      query: () => '/api/auth/profile/',
      providesTags: ['Me'],
    }),

    changePassword: builder.mutation<
      AuthTokens & { detail: string },
      { current_password: string; new_password: string; confirm_password: string }
    >({
      query: (body) => ({ url: '/api/auth/change-password/', method: 'POST', body }),
    }),

    refreshToken: builder.mutation<{ access: string; refresh?: string }, { refresh: string }>({
      query: (body) => ({
        url: '/api/auth/token/refresh/',
        method: 'POST',
        body,
      }),
    }),
  }),
})

export const {
  useLoginMutation,
  useMeQuery,
  useLazyMeQuery,
  useLogoutMutation,
  useProfileQuery,
  useChangePasswordMutation,
  useRefreshTokenMutation,
} = authApi
