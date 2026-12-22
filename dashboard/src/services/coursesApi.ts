import { baseApi } from "./baseApi";
import type { Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice, Enrollment, PaginatedResponse } from "@/types";

export const coursesApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ── Courses (no pagination — returns array directly) ──────────────────
    getCourses: build.query<Course[], void>({
      query: () => "dashboard/courses/",
      providesTags: ["Course"],
    }),
    /** Server-paginated course list (Courses page). `getCourses` stays for pickers. */
    getCoursesPage: build.query<PaginatedResponse<Course> & { active?: number }, { page: number; search?: string }>({
      query: (params) => ({ url: "dashboard/courses/", params }),
      providesTags: ["Course"],
    }),
    getCourse: build.query<Course, number>({
      query: (id) => `dashboard/courses/${id}/`,
      providesTags: (_r, _e, id) => [{ type: "Course", id }],
    }),
    createCourse: build.mutation<Course, Partial<Course>>({
      query: (body) => ({ url: "dashboard/courses/", method: "POST", body }),
      invalidatesTags: ["Course"],
    }),
    updateCourse: build.mutation<Course, { id: number } & Partial<Course>>({
      query: ({ id, ...body }) => ({ url: `dashboard/courses/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Course"],
    }),
    deleteCourse: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/courses/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Course"],
    }),

    // ── Enrollments (manual grant / revoke) ───────────────────────────────
    getEnrollments: build.query<PaginatedResponse<Enrollment>, { course?: number; search?: string; page: number }>({
      query: (params) => ({ url: "dashboard/enrollments/", params }),
      providesTags: ["Order"],
    }),
    grantEnrollment: build.mutation<Enrollment, { course: number; phone: string }>({
      query: (body) => ({ url: "dashboard/enrollments/", method: "POST", body }),
      invalidatesTags: ["Order"],
    }),
    /** Staff extension: days added to the later of now and the current end, or lifetime. Logged server-side. */
    extendEnrollment: build.mutation<Enrollment, { id: number; days?: number; lifetime?: boolean }>({
      query: ({ id, ...body }) => ({ url: `dashboard/enrollments/${id}/extend/`, method: "POST", body }),
      invalidatesTags: ["Order"],
    }),
    revokeEnrollment: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/enrollments/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Order"],
    }),

    // ── Modules ───────────────────────────────────────────────────────────
    getCourseModules: build.query<CourseModule[], number>({
      query: (courseId) => `dashboard/modules/?course=${courseId}`,
      providesTags: (_r, _e, id) => [{ type: "Module", id }],
    }),
    createModule: build.mutation<CourseModule, Partial<CourseModule>>({
      query: (body) => ({ url: "dashboard/modules/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    updateModule: build.mutation<CourseModule, { id: number } & Partial<CourseModule>>({
      query: ({ id, ...body }) => ({ url: `dashboard/modules/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Module"],
    }),
    deleteModule: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/modules/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),
    uploadModuleImage: build.mutation<CourseModule, { id: number; formData: FormData }>({
      query: ({ id, formData }) => ({ url: `dashboard/modules/${id}/`, method: "PATCH", body: formData }),
      invalidatesTags: ["Module"],
    }),
    uploadCourseThumbnail: build.mutation<Course, { id: number; formData: FormData }>({
      query: ({ id, formData }) => ({ url: `dashboard/courses/${id}/`, method: "PATCH", body: formData }),
      invalidatesTags: ["Course"],
    }),

    // ── Lectures ──────────────────────────────────────────────────────────
    getModuleLectures: build.query<Lecture[], number>({
      query: (moduleId) => `dashboard/lectures/?module=${moduleId}`,
      providesTags: ["Module"],
    }),
    createLecture: build.mutation<Lecture, Partial<Lecture>>({
      query: (body) => ({ url: "dashboard/lectures/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    uploadLecture: build.mutation<Lecture, FormData>({
      query: (body) => ({ url: "dashboard/lectures/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    updateLecture: build.mutation<Lecture, { id: number } & Partial<Lecture>>({
      query: ({ id, ...body }) => ({ url: `dashboard/lectures/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Module"],
    }),
    deleteLecture: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/lectures/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),

    // ── Documents ─────────────────────────────────────────────────────────
    getModuleDocuments: build.query<Document[], number>({
      query: (moduleId) => `dashboard/documents/?module=${moduleId}`,
      providesTags: ["Module"],
    }),
    createDocument: build.mutation<Document, FormData>({
      query: (body) => ({ url: "dashboard/documents/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    deleteDocument: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/documents/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),

    // ── Assessments ───────────────────────────────────────────────────────
    getAllAssessments: build.query<PaginatedResponse<Assessment>, { course?: number; type?: string; page: number; page_size?: number }>({
      query: ({ course, type, page, page_size }) => ({
        url: "dashboard/assessments/",
        params: { course, type, page, page_size },
      }),
      providesTags: ["Module"],
    }),
    getModuleAssessments: build.query<Assessment[], number>({
      query: (moduleId) => `dashboard/assessments/?module=${moduleId}`,
      providesTags: ["Module"],
    }),
    createAssessment: build.mutation<Assessment, Partial<Assessment>>({
      query: (body) => ({ url: "dashboard/assessments/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    updateAssessment: build.mutation<Assessment, { id: number } & Partial<Assessment>>({
      query: ({ id, ...body }) => ({ url: `dashboard/assessments/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Module"],
    }),
    deleteAssessment: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/assessments/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),

    // ── Questions ─────────────────────────────────────────────────────────
    getAssessmentQuestions: build.query<Question[], number>({
      query: (assessmentId) => `dashboard/questions/?assessment=${assessmentId}`,
      providesTags: ["Module"],
    }),
    createQuestion: build.mutation<Question, Partial<Question>>({
      query: (body) => ({ url: "dashboard/questions/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    updateQuestion: build.mutation<Question, { id: number } & Partial<Question>>({
      query: ({ id, ...body }) => ({ url: `dashboard/questions/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Module"],
    }),
    uploadQuestionImage: build.mutation<Question, { id: number; formData: FormData }>({
      query: ({ id, formData }) => ({ url: `dashboard/questions/${id}/`, method: "PATCH", body: formData }),
      invalidatesTags: ["Module"],
    }),
    deleteQuestion: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/questions/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),

    // ── Choices ───────────────────────────────────────────────────────────
    createChoice: build.mutation<QuestionChoice, Partial<QuestionChoice>>({
      query: (body) => ({ url: "dashboard/choices/", method: "POST", body }),
      invalidatesTags: ["Module"],
    }),
    updateChoice: build.mutation<QuestionChoice, { id: number } & Partial<QuestionChoice>>({
      query: ({ id, ...body }) => ({ url: `dashboard/choices/${id}/`, method: "PATCH", body }),
      invalidatesTags: ["Module"],
    }),
    deleteChoice: build.mutation<void, number>({
      query: (id) => ({ url: `dashboard/choices/${id}/`, method: "DELETE" }),
      invalidatesTags: ["Module"],
    }),
  }),
});

export const {
  useGetCoursesQuery, useGetCoursesPageQuery, useGetCourseQuery, useCreateCourseMutation, useUpdateCourseMutation, useDeleteCourseMutation,
  useUploadCourseThumbnailMutation,
  useGetEnrollmentsQuery, useGrantEnrollmentMutation, useRevokeEnrollmentMutation, useExtendEnrollmentMutation,
  useGetCourseModulesQuery, useCreateModuleMutation, useUpdateModuleMutation, useDeleteModuleMutation, useUploadModuleImageMutation,
  useGetModuleLecturesQuery, useCreateLectureMutation, useUploadLectureMutation, useUpdateLectureMutation, useDeleteLectureMutation,
  useGetModuleDocumentsQuery, useCreateDocumentMutation, useDeleteDocumentMutation,
  useGetAllAssessmentsQuery, useGetModuleAssessmentsQuery,
  useCreateAssessmentMutation, useUpdateAssessmentMutation, useDeleteAssessmentMutation,
  useGetAssessmentQuestionsQuery, useCreateQuestionMutation, useUpdateQuestionMutation, useUploadQuestionImageMutation, useDeleteQuestionMutation,
  useCreateChoiceMutation, useUpdateChoiceMutation, useDeleteChoiceMutation,
} = coursesApi;
