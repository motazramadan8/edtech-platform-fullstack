import { baseApi } from './baseApi'
import type { AuthTokens, CurrentUser } from '@/types/api'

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
  useRefreshTokenMutation,
} = authApi
