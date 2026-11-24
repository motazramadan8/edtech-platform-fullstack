import { baseApi } from "./baseApi";
import type { PaginatedResponse } from "@/types";

export type LookupResource = "nationalities" | "governorates" | "education-systems" | "contact-slots" | "english-levels";

export interface SettingItem {
  id: number;
  name_ar?: string;
  name_en?: string;
  label_ar?: string;
  label_en?: string;
  is_active: boolean;
  order: number;
}

export interface StaffUser {
  id: number;
  phone_number: string;
  user_type: string;
  is_staff: boolean;
  is_superuser: boolean;
  is_active: boolean;
  date_joined: string;
  password?: string;
  roles?: string[];
}

export const settingsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ── Lookups ───────────────────────────────────────────────────────────
    /** Server-paginated page of one lookup table (Settings page). The array queries below stay for pickers. */
    getLookupPage: build.query<PaginatedResponse<SettingItem>, { resource: LookupResource; page: number }>({
      query: ({ resource, page }) => ({ url: `dashboard/settings/${resource}/`, params: { page } }),
      providesTags: ["Report"],
    }),
    getNationalities:    build.query<SettingItem[], void>({ query: () => "dashboard/settings/nationalities/",     providesTags: ["Report"] }),
    createNationality:   build.mutation<SettingItem, Partial<SettingItem>>({ query: (b) => ({ url: "dashboard/settings/nationalities/",     method: "POST",   body: b }), invalidatesTags: ["Report"] }),
    updateNationality:   build.mutation<SettingItem, { id: number } & Partial<SettingItem>>({ query: ({ id, ...b }) => ({ url: `dashboard/settings/nationalities/${id}/`,    method: "PATCH",  body: b }), invalidatesTags: ["Report"] }),
    deleteNationality:   build.mutation<void, number>({ query: (id) => ({ url: `dashboard/settings/nationalities/${id}/`,    method: "DELETE" }), invalidatesTags: ["Report"] }),

    getGovernorates:     build.query<SettingItem[], void>({ query: () => "dashboard/settings/governorates/",      providesTags: ["Report"] }),
    createGovernorate:   build.mutation<SettingItem, Partial<SettingItem>>({ query: (b) => ({ url: "dashboard/settings/governorates/",      method: "POST",   body: b }), invalidatesTags: ["Report"] }),
    updateGovernorate:   build.mutation<SettingItem, { id: number } & Partial<SettingItem>>({ query: ({ id, ...b }) => ({ url: `dashboard/settings/governorates/${id}/`,     method: "PATCH",  body: b }), invalidatesTags: ["Report"] }),
    deleteGovernorate:   build.mutation<void, number>({ query: (id) => ({ url: `dashboard/settings/governorates/${id}/`,     method: "DELETE" }), invalidatesTags: ["Report"] }),

    getEducationSystems: build.query<SettingItem[], void>({ query: () => "dashboard/settings/education-systems/", providesTags: ["Report"] }),
    createEducationSystem:build.mutation<SettingItem, Partial<SettingItem>>({ query: (b) => ({ url: "dashboard/settings/education-systems/", method: "POST",   body: b }), invalidatesTags: ["Report"] }),
    updateEducationSystem:build.mutation<SettingItem, { id: number } & Partial<SettingItem>>({ query: ({ id, ...b }) => ({ url: `dashboard/settings/education-systems/${id}/`,method: "PATCH",  body: b }), invalidatesTags: ["Report"] }),
    deleteEducationSystem:build.mutation<void, number>({ query: (id) => ({ url: `dashboard/settings/education-systems/${id}/`,method: "DELETE" }), invalidatesTags: ["Report"] }),

    getContactSlots:     build.query<SettingItem[], void>({ query: () => "dashboard/settings/contact-slots/",     providesTags: ["Report"] }),
    createContactSlot:   build.mutation<SettingItem, Partial<SettingItem>>({ query: (b) => ({ url: "dashboard/settings/contact-slots/",     method: "POST",   body: b }), invalidatesTags: ["Report"] }),
    updateContactSlot:   build.mutation<SettingItem, { id: number } & Partial<SettingItem>>({ query: ({ id, ...b }) => ({ url: `dashboard/settings/contact-slots/${id}/`,    method: "PATCH",  body: b }), invalidatesTags: ["Report"] }),
    deleteContactSlot:   build.mutation<void, number>({ query: (id) => ({ url: `dashboard/settings/contact-slots/${id}/`,    method: "DELETE" }), invalidatesTags: ["Report"] }),

    getEnglishLevels:    build.query<SettingItem[], void>({ query: () => "dashboard/settings/english-levels/",    providesTags: ["Report"] }),
    createEnglishLevel:  build.mutation<SettingItem, Partial<SettingItem>>({ query: (b) => ({ url: "dashboard/settings/english-levels/",    method: "POST",   body: b }), invalidatesTags: ["Report"] }),
    updateEnglishLevel:  build.mutation<SettingItem, { id: number } & Partial<SettingItem>>({ query: ({ id, ...b }) => ({ url: `dashboard/settings/english-levels/${id}/`,   method: "PATCH",  body: b }), invalidatesTags: ["Report"] }),
    deleteEnglishLevel:  build.mutation<void, number>({ query: (id) => ({ url: `dashboard/settings/english-levels/${id}/`,   method: "DELETE" }), invalidatesTags: ["Report"] }),

    // ── Staff users ───────────────────────────────────────────────────────
    getStaffUsers:   build.query<StaffUser[], void>({ query: () => "dashboard/staff/", providesTags: ["Staff"] }),
    createStaffUser: build.mutation<StaffUser, Partial<StaffUser>>({ query: (b) => ({ url: "dashboard/staff/", method: "POST", body: b }), invalidatesTags: ["Staff"] }),
    updateStaffUser: build.mutation<StaffUser, { id: number } & Partial<StaffUser>>({ query: ({ id, ...b }) => ({ url: `dashboard/staff/${id}/`, method: "PATCH", body: b }), invalidatesTags: ["Staff"] }),
    deleteStaffUser: build.mutation<void, number>({ query: (id) => ({ url: `dashboard/staff/${id}/`, method: "DELETE" }), invalidatesTags: ["Staff"] }),
  }),
});

export const {
  useGetLookupPageQuery,
  useGetNationalitiesQuery, useCreateNationalityMutation, useUpdateNationalityMutation, useDeleteNationalityMutation,
  useGetGovernoratesQuery, useCreateGovernorateMutation, useUpdateGovernorateMutation, useDeleteGovernorateMutation,
  useGetEducationSystemsQuery, useCreateEducationSystemMutation, useUpdateEducationSystemMutation, useDeleteEducationSystemMutation,
  useGetContactSlotsQuery, useCreateContactSlotMutation, useUpdateContactSlotMutation, useDeleteContactSlotMutation,
  useGetEnglishLevelsQuery, useCreateEnglishLevelMutation, useUpdateEnglishLevelMutation, useDeleteEnglishLevelMutation,
  useGetStaffUsersQuery, useCreateStaffUserMutation, useUpdateStaffUserMutation, useDeleteStaffUserMutation,
} = settingsApi;
