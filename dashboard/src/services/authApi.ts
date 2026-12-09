import { baseApi } from "./baseApi";
import type { User } from "@/types";
import type { StaffMe } from "@/lib/access";

export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    staffLogin: build.mutation<{ access: string; refresh?: string; refresh_in_cookie?: boolean }, { phone_number: string; password: string }>({
      query: (body) => ({ url: "auth/login/", method: "POST", body }),
    }),
    getMe: build.query<User, void>({
      query: () => "auth/me/",
    }),
    getStaffMe: build.query<StaffMe, void>({
      query: () => "dashboard/staff/me/",
      providesTags: ["Staff"],
    }),
    staffLogout: build.mutation<void, { refresh: string }>({
      query: (body) => ({ url: "auth/logout/", method: "POST", body }),
    }),
  }),
});

export const { useStaffLoginMutation, useGetMeQuery, useGetStaffMeQuery, useStaffLogoutMutation } = authApi;
