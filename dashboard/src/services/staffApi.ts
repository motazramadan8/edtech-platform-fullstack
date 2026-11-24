import type { PaginatedResponse } from "@/types";
import { baseApi } from "./baseApi";

export interface StaffMember {
  id: number;
  full_name: string;
  phone_number: string;
  is_staff: boolean;
  is_superuser: boolean;
  is_active: boolean;
  date_joined: string;
  last_login: string | null;
  roles: string[];
  direct_permissions: string[];
  effective_permission_count: number | null;
}

export interface StaffWrite {
  full_name?: string;
  phone_number?: string;
  password?: string;
  is_superuser?: boolean;
  is_active?: boolean;
  roles?: string[];
  /** direct (extra) permissions, "app.codename" */
  permissions?: string[];
}

export interface Role {
  id: number;
  name: string;
  permissions: string[];
  is_builtin: boolean;
  user_count: number;
  users: { id: number; phone_number: string; full_name: string }[];
}

export interface CatalogPermission { code: string; action: "view" | "add" | "change" | "delete" | "custom"; name: string }
export interface CatalogModel { model: string; label: string; label_en: string; permissions: CatalogPermission[] }
export interface CatalogApp { app: string; label: string; models: CatalogModel[] }

export interface StaffMe {
  id: number;
  full_name: string;
  is_superuser: boolean;
  can_manage_staff: boolean;
  roles: string[];
  permissions: string[];
}

export const staffApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listStaff: build.query<PaginatedResponse<StaffMember> & { superusers?: number }, { page: number; search?: string }>({
      query: (params) => ({ url: "dashboard/staff/", params }), providesTags: ["Staff"],
    }),
    staffMe: build.query<StaffMe, void>({ query: () => "dashboard/staff/me/", providesTags: ["Staff"] }),
    createStaff: build.mutation<StaffMember, StaffWrite>({
      query: (body) => ({ url: "dashboard/staff/", method: "POST", body }), invalidatesTags: ["Staff"],
    }),
    updateStaff: build.mutation<StaffMember, { id: number } & StaffWrite>({
      query: ({ id, ...body }) => ({ url: `dashboard/staff/${id}/`, method: "PATCH", body }), invalidatesTags: ["Staff"],
    }),
    deleteStaff: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/staff/${id}/`, method: "DELETE" }), invalidatesTags: ["Staff"],
    }),
    logoutStaff: build.mutation<{ detail: string }, number>({
      query: (id) => ({ url: `dashboard/staff/${id}/logout/`, method: "POST" }),
    }),
    listRoles: build.query<Role[], void>({ query: () => "dashboard/roles/", providesTags: ["Staff"] }),
    /** Server-paginated roles (roles table). `listRoles` stays for the role picker. */
    listRolesPage: build.query<PaginatedResponse<Role>, { page: number }>({
      query: ({ page }) => ({ url: "dashboard/roles/", params: { page } }), providesTags: ["Staff"],
    }),
    createRole: build.mutation<Role, { name: string; permissions: string[] }>({
      query: (body) => ({ url: "dashboard/roles/", method: "POST", body }), invalidatesTags: ["Staff"],
    }),
    updateRole: build.mutation<Role, { id: number; name?: string; permissions?: string[] }>({
      query: ({ id, ...body }) => ({ url: `dashboard/roles/${id}/`, method: "PATCH", body }), invalidatesTags: ["Staff"],
    }),
    deleteRole: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/roles/${id}/`, method: "DELETE" }), invalidatesTags: ["Staff"],
    }),
    duplicateRole: build.mutation<Role, number>({
      query: (id) => ({ url: `dashboard/roles/${id}/duplicate/`, method: "POST" }), invalidatesTags: ["Staff"],
    }),
    permissionCatalog: build.query<CatalogApp[], void>({ query: () => "dashboard/permissions/" }),
  }),
});

export const {
  useListStaffQuery, useStaffMeQuery, useCreateStaffMutation, useUpdateStaffMutation, useDeleteStaffMutation,
  useLogoutStaffMutation, useListRolesQuery, useListRolesPageQuery, useCreateRoleMutation, useUpdateRoleMutation, useDeleteRoleMutation,
  useDuplicateRoleMutation, usePermissionCatalogQuery,
} = staffApi;
