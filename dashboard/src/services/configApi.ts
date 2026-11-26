import { baseApi } from "./baseApi";
import type { FlagName } from "@/lib/flags.gen";

/** GET /api/client-config/: public, non-secret runtime settings of this server (backend/core/views.py). */
export interface ClientConfig {
  slug: string;
  brand_name: string;
  legal_name: string;
  currency: string;
  phone_country: string;
  /** Feature flags for the frontends (backend/core/flags.py). Read them with useFlag(), never directly. */
  flags: Partial<Record<FlagName, boolean>>;
}

export const configApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    clientConfig: builder.query<ClientConfig, void>({
      query: () => "client-config/",
      keepUnusedDataFor: 3600,
    }),
  }),
});

export const { useClientConfigQuery } = configApi;
