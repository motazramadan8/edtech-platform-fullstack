import { baseApi } from "./baseApi";

/**
 * GET /api/dashboard/features-state/ (backend core.views.FeaturesStateView): staff only, never cached by the server
 * (`private, no-store`). The flags file's state, whether the service is paused (core.suspension.is_suspended) and
 * the support WhatsApp group link from the signed file (or null). Read it through lib/suspension.ts
 * (useSuspension, useReadOnly), never directly.
 */
export interface FeaturesState {
  state: "valid" | "warning" | "critical" | "grace" | "expired" | "invalid" | "none";
  days_left: number | null;
  suspended?: boolean;
  support_whatsapp_url?: string | null;
}

/** At most one request a minute while the dashboard is open (plus one when the window regains focus). */
export const FEATURES_STATE_POLL_MS = 60_000;

export const featuresStateApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    featuresState: builder.query<FeaturesState, void>({
      query: () => "dashboard/features-state/",
      keepUnusedDataFor: 0,
    }),
  }),
});

export const { useFeaturesStateQuery } = featuresStateApi;
