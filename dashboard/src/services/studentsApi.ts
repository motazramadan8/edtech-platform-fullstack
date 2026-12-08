import { baseApi } from "./baseApi";
import type { PaginatedResponse, PendingStudent, Student, StudentStatus } from "@/types";

export const studentsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getStudents: build.query<PaginatedResponse<Student>, { page?: number; page_size?: number; search?: string; status?: StudentStatus }>({
      query: ({ page = 1, page_size, search, status }) => ({
        url: "dashboard/students/",
        params: { page, page_size, search, status },
      }),
      providesTags: ["Student"],
    }),
    getStudent: build.query<Student, number>({
      query: (id) => `dashboard/students/${id}/`,
      providesTags: (_r, _e, id) => [{ type: "Student", id }],
    }),
    approveStudent: build.mutation<Student, number>({
      query: (id) => ({ url: `dashboard/students/${id}/approve/`, method: "POST" }),
      invalidatesTags: ["Student"],
    }),
    rejectStudent: build.mutation<Student, number>({
      query: (id) => ({ url: `dashboard/students/${id}/reject/`, method: "POST" }),
      invalidatesTags: ["Student"],
    }),
    updateStudent: build.mutation<Student, { id: number } & Partial<Student>>({
      query: ({ id, ...body }) => ({ url: `dashboard/students/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Student"],
    }),
    suspendStudent: build.mutation<Student, { id: number; reason?: string }>({
      query: ({ id, reason = "" }) => ({ url: `dashboard/students/${id}/suspend/`, method: "POST", body: { reason } }),
      invalidatesTags: ["Student"],
    }),
    unsuspendStudent: build.mutation<Student, number>({
      query: (id) => ({ url: `dashboard/students/${id}/unsuspend/`, method: "POST" }),
      invalidatesTags: ["Student"],
    }),
    getPendingAllTracks: build.query<PendingStudent[], void>({
      query: () => "dashboard/pending-students/",
      providesTags: ["Student"],
    }),
    /** Server-paginated pending registrations, optionally limited to some tracks. */
    getPendingTracksPage: build.query<PaginatedResponse<PendingStudent>, { page: number; tracks?: string }>({
      query: (params) => ({ url: "dashboard/pending-students/", params }),
      providesTags: ["Student"],
    }),
    decidePending: build.mutation<void, { track: PendingStudent["track"]; id: number; decision: "approve" | "reject" }>({
      query: (body) => ({ url: "dashboard/pending-students/", method: "POST", body }),
      invalidatesTags: ["Student"],
    }),
    getPendingStudents: build.query<PaginatedResponse<Student>, void>({
      query: () => "dashboard/students/?is_approved=false",
      providesTags: ["Student"],
    }),
  }),
});

export const {
  useGetStudentsQuery,
  useGetStudentQuery,
  useApproveStudentMutation,
  useRejectStudentMutation,
  useUpdateStudentMutation,
  useSuspendStudentMutation,
  useUnsuspendStudentMutation,
  useGetPendingStudentsQuery,
  useGetPendingAllTracksQuery,
  useGetPendingTracksPageQuery,
  useDecidePendingMutation,
} = studentsApi;
