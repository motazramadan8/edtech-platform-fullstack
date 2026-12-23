/** Exam locks (backend courses/locks.py): which exam controls which items of a course, and per-student exceptions. */
import { baseApi } from "./baseApi";

export type LockKind = "module" | "lecture" | "document" | "assessment";
export interface LockTarget { kind: LockKind; id: number; title: string }
export interface LockRule {
  id: number; course: number; assessment: number; assessment_title: string;
  min_score_pct: number | null; is_active: boolean; targets: LockTarget[]; active_overrides: number;
}
export interface LockOverride {
  id: number; user: number; student: string; reason: string; expires_at: string | null; created_at: string;
  created_by: string | null; revoked_at: string | null; active: boolean;
}
export interface LockRuleBody {
  assessment?: number; min_score_pct?: number | null; is_active?: boolean; targets?: { kind: LockKind; id: number }[];
}

export const locksApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getCourseLocks: build.query<LockRule[], number>({
      query: (courseId) => `dashboard/courses/${courseId}/locks/`,
      providesTags: ["Locks"],
    }),
    createLock: build.mutation<LockRule, { courseId: number } & LockRuleBody>({
      query: ({ courseId, ...body }) => ({ url: `dashboard/courses/${courseId}/locks/`, method: "POST", body }),
      invalidatesTags: ["Locks"],
    }),
    updateLock: build.mutation<LockRule, { id: number } & LockRuleBody>({
      query: ({ id, ...body }) => ({ url: `dashboard/course-locks/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Locks"],
    }),
    deleteLock: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/course-locks/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Locks"],
    }),
    getLockOverrides: build.query<LockOverride[], number>({
      query: (id) => `dashboard/course-locks/${id}/overrides/`,
      providesTags: ["Locks"],
    }),
    addLockOverride: build.mutation<LockOverride, { id: number; user: number; reason: string; expires_at?: string | null }>({
      query: ({ id, ...body }) => ({ url: `dashboard/course-locks/${id}/overrides/`, method: "POST", body }),
      invalidatesTags: ["Locks"],
    }),
    revokeLockOverride: build.mutation<void, { id: number; overrideId: number }>({
      query: ({ id, overrideId }) => ({ url: `dashboard/course-locks/${id}/overrides/${overrideId}/revoke/`, method: "POST" }),
      invalidatesTags: ["Locks"],
    }),
  }),
});

export const {
  useGetCourseLocksQuery, useCreateLockMutation, useUpdateLockMutation, useDeleteLockMutation,
  useGetLockOverridesQuery, useAddLockOverrideMutation, useRevokeLockOverrideMutation,
} = locksApi;
