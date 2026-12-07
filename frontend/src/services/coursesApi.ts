import { baseApi } from "./baseApi";
import type {
  Course,
  CourseList,
  CourseModule,
  CourseTree,
  Lecture,
  LectureVideo,
  Document,
  Assessment,
  AssessmentAttemptResult,
  PaginatedResponse,
} from "@/types/api";

export const coursesApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getCourses: builder.query<PaginatedResponse<CourseList>, void>({
      query: () => "/api/courses/",
      providesTags: ["Course"],
    }),
    getCourse: builder.query<Course, number>({
      query: (id) => `/api/courses/${id}/`,
      providesTags: (_r, _e, id) => [{ type: "Course", id }],
    }),
    getCourseTree: builder.query<CourseTree, number>({
      query: (courseId) => `/api/courses/${courseId}/tree/`,
      providesTags: (_r, _e, courseId) => [{ type: "CourseModule", id: courseId }],
    }),
    getCourseModules: builder.query<CourseModule[], number>({
      query: (courseId) => `/api/courses/${courseId}/modules/`,
      providesTags: (_r, _e, courseId) => [
        { type: "CourseModule", id: courseId },
      ],
    }),
    getCourseModule: builder.query<
      CourseModule,
      { courseId: number; moduleId: number }
    >({
      query: ({ courseId, moduleId }) =>
        `/api/courses/${courseId}/modules/${moduleId}/`,
    }),
    getDocument: builder.query<Document, { courseId: number; documentId: number }>({
      query: ({ courseId, documentId }) =>
        `/api/courses/${courseId}/documents/${documentId}/`,
    }),
    getLecture: builder.query<Lecture, { courseId: number; lectureId: number }>(
      {
        query: ({ courseId, lectureId }) =>
          `/api/courses/${courseId}/lectures/${lectureId}/`,
      },
    ),
    // Fresh signed video URLs for an open lecture (the player renews them before they expire; nothing cached).
    getLecturePlayback: builder.query<{ video: LectureVideo }, { courseId: number; lectureId: number }>({
      query: ({ courseId, lectureId }) =>
        `/api/courses/${courseId}/lectures/${lectureId}/playback/`,
      keepUnusedDataFor: 0,
    }),
    getAssessmentDirect: builder.query<
      Assessment,
      { courseId: number; assessmentId: number }
    >({
      query: ({ courseId, assessmentId }) =>
        `/api/courses/${courseId}/assessments/${assessmentId}/`,
    }),
    getAssessment: builder.query<
      Assessment,
      { courseId: number; moduleId: number; assessmentId: number }
    >({
      query: ({ courseId, moduleId, assessmentId }) =>
        `/api/courses/${courseId}/modules/${moduleId}/assessments/${assessmentId}/`,
    }),
    // Server record of when the student starts (the server enforces the time limit from it). Idempotent.
    startAssessment: builder.mutation<
      { started_at: string; deadline: string | null; time_limit: number | null; server_now?: string },
      { courseId: number; assessmentId: number }
    >({
      query: ({ courseId, assessmentId }) => ({
        url: `/api/courses/${courseId}/assessments/${assessmentId}/start/`,
        method: 'POST',
      }),
    }),
    submitAssessment: builder.mutation<
      AssessmentAttemptResult,
      {
        courseId: number
        assessmentId: number
        duration_seconds: number
        answers: Record<number, { selected_choice_ids: number[]; text_answer: string }>
      }
    >({
      query: ({ courseId, assessmentId, ...body }) => ({
        url: `/api/courses/${courseId}/assessments/${assessmentId}/submit/`,
        method: 'POST',
        body,
      }),
    }),
  }),
});

export const {
  useGetCoursesQuery,
  useGetCourseQuery,
  useGetCourseTreeQuery,
  useGetCourseModulesQuery,
  useGetCourseModuleQuery,
  useGetDocumentQuery,
  useGetLectureQuery,
  useLazyGetLecturePlaybackQuery,
  useGetAssessmentDirectQuery,
  useGetAssessmentQuery,
  useStartAssessmentMutation,
  useSubmitAssessmentMutation,
} = coursesApi;
