import { baseApi } from "./baseApi";
import type { User } from "@/types";

export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    staffLogin: build.mutation<{ access: string; refresh: string }, { phone_number: string; password: string }>({
      query: (body) => ({ url: "auth/login/", method: "POST", body }),
    }),
    getMe: build.query<User, void>({
      query: () => "auth/me/",
    }),
    staffLogout: build.mutation<void, { refresh: string }>({
      query: (body) => ({ url: "auth/logout/", method: "POST", body }),
    }),
  }),
});

export const { useStaffLoginMutation, useGetMeQuery, useStaffLogoutMutation } = authApi;
