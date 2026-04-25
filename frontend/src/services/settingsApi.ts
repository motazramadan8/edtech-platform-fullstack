import { baseApi } from './baseApi'
import type { RegistrationChoices } from '@/types/api'

export const settingsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getRegistrationChoices: builder.query<RegistrationChoices, void>({
      query: () => '/api/settings/registration-choices/',
    }),
  }),
})

export const { useGetRegistrationChoicesQuery } = settingsApi
