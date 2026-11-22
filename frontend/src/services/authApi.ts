import { baseApi } from './baseApi'
import type { AccountProfile, AuthTokens, CurrentUser } from '@/types/api'

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation<AuthTokens, { phone_number: string; password: string }>({
      query: (credentials) => ({
        url: '/api/auth/login/',
        method: 'POST',
        body: credentials,
      }),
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
