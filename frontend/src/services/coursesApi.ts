import { baseApi } from "./baseApi";
import type {
  Course,
  CourseList,
  CourseModule,
  Lecture,
  Document,
  Assessment,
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
  }),
});

export const {
  useGetCoursesQuery,
  useGetCourseQuery,
  useGetCourseModulesQuery,
  useGetCourseModuleQuery,
  useGetDocumentQuery,
  useGetLectureQuery,
  useGetAssessmentDirectQuery,
  useGetAssessmentQuery,
} = coursesApi;
