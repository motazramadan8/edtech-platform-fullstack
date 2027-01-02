import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from "@reduxjs/toolkit/query";
import type { RootState } from "@/store";
import { hardRedirectToLogin } from "@/lib/session";
import { currentLanguage } from "@/i18n";
import { AUTH_APP, inCookieMode, oneTabAtATime, refreshRefused, storedRefresh, wantsCookie } from "@/lib/authSession";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

const fetchQuery = fetchBaseQuery({
  baseUrl: `${API_URL}/api/`,
  prepareHeaders(headers, { getState }) {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set("Authorization", `Bearer ${token}`);
    headers.set("Accept-Language", currentLanguage()); // API messages follow the dashboard language
    return headers;
  },
});

// SEC-6: on a cookie-mode server, auth/* requests name the app and carry credentials (lib/authSession.ts).
const rawBase: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = (args, api, extra) => {
  const a: FetchArgs = typeof args === "string" ? { url: args } : args;
  if (!wantsCookie(a.url)) return fetchQuery(args, api, extra);
  const headers = new Headers(a.headers as HeadersInit | undefined);
  headers.set("X-Auth-App", AUTH_APP);
  return fetchQuery({ ...a, credentials: "include", headers }, api, extra);
};

// Single-flight refresh: concurrent 401s share one refresh request (rotation-safe).
// true: signed in again; false: the session is over; an error: the refresh did not get through (the session stays).
let refreshPromise: Promise<boolean | FetchBaseQueryError> | null = null;

const baseQueryWithRefresh: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extra
) => {
  let result = await rawBase(args, api, extra);
  if (result.error?.status === 401) {
    if (!refreshPromise) {
      refreshPromise = oneTabAtATime(async (): Promise<boolean | FetchBaseQueryError> => {
        // read inside the lock: another tab may have just stored a new one
        const refresh = storedRefresh() ?? (api.getState() as RootState).auth.refreshToken;
        const { setTokens, logout } = await import("@/services/authSlice");
        if (!refresh && !inCookieMode()) {
          api.dispatch(logout());
          return false;
        }
        const renew = (token: string | null) => rawBase(
          // cookie mode: no body token, the browser sends the staff app's httpOnly cookie
          { url: "auth/token/refresh/", method: "POST", body: token ? { refresh: token } : {} },
          api,
          extra
        );
        let refreshResult = await renew(refresh);
        // Refused because another tab renewed it in the same moment (a token works once): use the one it stored.
        const newer = storedRefresh();
        if (refreshRefused(refreshResult.error) && newer && newer !== refresh) refreshResult = await renew(newer);
        if (refreshResult.data) {
          api.dispatch(setTokens(refreshResult.data as { access: string; refresh?: string; refresh_in_cookie?: boolean }));
          return true;
        }
        if (!refreshRefused(refreshResult.error)) return refreshResult.error ?? false;
        // Session over (expired / revoked elsewhere): reload into /login instead of keeping stale pages.
        api.dispatch(logout());
        hardRedirectToLogin();
        return false;
      }).finally(() => {
        setTimeout(() => { refreshPromise = null; }, 0);
      });
    }
    const refreshed = await refreshPromise;
    if (typeof refreshed === "object") return { error: refreshed };   // not the 401: the caller may try again
    if (refreshed) result = await rawBase(args, api, extra);
  }
  return result;
};

export const baseApi = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithRefresh,
  tagTypes: ["Course", "Module", "Student", "Staff", "Report", "Behavior", "Order", "Library", "Tree", "Question", "Assessment", "Locks", "Speaking", "Devices"],
  endpoints: () => ({}),
});
