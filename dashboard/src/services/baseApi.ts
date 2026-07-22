import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from "@reduxjs/toolkit/query";
import type { RootState } from "@/store";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

const rawBase = fetchBaseQuery({
  baseUrl: `${API_URL}/api/`,
  prepareHeaders(headers, { getState }) {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return headers;
  },
});

const baseQueryWithRefresh: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extra
) => {
  let result = await rawBase(args, api, extra);
  if (result.error?.status === 401) {
    const refresh = (api.getState() as RootState).auth.refreshToken;
    if (refresh) {
      const refreshResult = await rawBase(
        { url: "auth/token/refresh/", method: "POST", body: { refresh } },
        api,
        extra
      );
      if (refreshResult.data) {
        const { dispatch } = api;
        const { setTokens } = await import("@/services/authSlice");
        dispatch(setTokens(refreshResult.data as { access: string }));
        result = await rawBase(args, api, extra);
      }
    }
  }
  return result;
};

export const baseApi = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithRefresh,
  tagTypes: ["Course", "Module", "Student", "Staff", "Report", "Behavior", "Order"],
  endpoints: () => ({}),
});
