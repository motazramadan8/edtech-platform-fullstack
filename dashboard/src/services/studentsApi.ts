import { baseApi } from "./baseApi";
import type { PaginatedResponse, Student } from "@/types";

export const studentsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getStudents: build.query<PaginatedResponse<Student>, { page?: number; search?: string; approved?: boolean }>({
      query: ({ page = 1, search, approved }) => ({
        url: "dashboard/students/",
        params: { page, search, is_approved: approved },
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
  useGetPendingStudentsQuery,
} = studentsApi;
