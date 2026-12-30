import type { VStreamTicket } from "@/components/video/vstreamEngine";
import { baseApi } from "./baseApi";
import { isRefusal } from "@/lib/submitRetry";
import { resultsApi } from "./resultsApi";
import type {
  Course,
  CourseList,
  CourseModule,
  CourseTree,
  Lecture,
  LectureProgressState,
  LectureVideo,
  Document,
  Assessment,
  AssessmentAttemptResult,
  PaginatedResponse,
  Question,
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
    // "خلّصت الدرس" (§24): POST marks the lesson done, DELETE undoes the student's own mark. The answer updates the
    // open lecture and the course tree in place; the home overview (lessons, progress) is refetched.
    setLectureDone: builder.mutation<LectureProgressState, { courseId: number; lectureId: number; done: boolean }>({
      query: ({ courseId, lectureId, done }) => ({
        url: `/api/courses/${courseId}/lectures/${lectureId}/complete/`,
        method: done ? "POST" : "DELETE",
      }),
      async onQueryStarted({ courseId, lectureId }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (!data) {
          // refused or failed (e.g. 409: watching completed the lesson meanwhile, so it can no longer be undone):
          // reload the lecture and the course tree so the card shows the server's state, not the stale one
          dispatch(coursesApi.endpoints.getLecture.initiate({ courseId, lectureId }, { forceRefetch: true, subscribe: false }));
          dispatch(coursesApi.endpoints.getCourseTree.initiate(courseId, { forceRefetch: true, subscribe: false }));
          return;
        }
        dispatch(coursesApi.util.updateQueryData("getLecture", { courseId, lectureId }, (draft) => {
          draft.progress = data;
        }));
        dispatch(coursesApi.util.updateQueryData("getCourseTree", courseId, (draft) => {
          const done = new Set(draft.completed_lecture_ids ?? []);
          if (data.completed) done.add(lectureId);
          else done.delete(lectureId);
          draft.completed_lecture_ids = [...done].sort((a, b) => a - b);
          if (draft.opened_lecture_ids && !draft.opened_lecture_ids.includes(lectureId)) {
            draft.opened_lecture_ids = [...draft.opened_lecture_ids, lectureId].sort((a, b) => a - b);
          }
        }));
        dispatch(resultsApi.util.invalidateTags(["MyResults"]));
      },
    }),
    // The player's watch beat (components/video/watchProgress.ts). `keepalive`: the last one outlives the page. The answer
    // updates the open lecture; the outline and the home overview only when the lesson completed or playback stopped.
    sendWatchBeat: builder.mutation<LectureProgressState, { courseId: number; lectureId: number; position: number; parts: [number, number][]; last: boolean }>({
      query: ({ courseId, lectureId, position, parts }) => ({
        url: `/api/courses/${courseId}/lectures/${lectureId}/progress/`,
        method: "POST",
        body: { position, segments: parts },
        keepalive: true,
      }),
      async onQueryStarted({ courseId, lectureId, last }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({ data: null }));
        if (!data) return; // a lost beat is not an error for the student: the next one carries the position
        dispatch(coursesApi.util.updateQueryData("getLecture", { courseId, lectureId }, (draft) => { draft.progress = data; }));
        if (data.completed) {
          dispatch(coursesApi.util.updateQueryData("getCourseTree", courseId, (draft) => {
            const done = draft.completed_lecture_ids;
            if (done && !done.includes(lectureId)) draft.completed_lecture_ids = [...done, lectureId].sort((a, b) => a - b);
          }));
        }
        if (last) dispatch(resultsApi.util.invalidateTags(["MyResults"]));
      },
    }),
    // Fresh signed video URLs for an open lecture (the player renews them before they expire; nothing cached).
    getLecturePlayback: builder.query<{ video: LectureVideo }, { courseId: number; lectureId: number }>({
      query: ({ courseId, lectureId }) =>
        `/api/courses/${courseId}/lectures/${lectureId}/playback/`,
      keepUnusedDataFor: 0,
    }),
    getVStreamTicket: builder.query<VStreamTicket, { courseId: number; lectureId: number }>({
      query: ({ courseId, lectureId }) => `/api/courses/${courseId}/lectures/${lectureId}/vstream/`,
      keepUnusedDataFor: 0,
    }),
    getAssessmentDirect: builder.query<
      Assessment,
      { courseId: number; assessmentId: number }
    >({
      query: ({ courseId, assessmentId }) =>
        `/api/courses/${courseId}/assessments/${assessmentId}/`,
      providesTags: (_r, _e, { courseId, assessmentId }) => [{ type: 'Assessment', id: `${courseId}-${assessmentId}` }],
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
      /** questions: only a timed exam's, whose questions are sent with the start and not before */
      { started_at: string; deadline: string | null; time_limit: number | null; server_now?: string; questions?: Question[] },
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
        /** the server's started_at of this sitting: lets the server recognise a repeat of the same submit */
        started_at?: string
        /** the page's own name for this sitting (lib/sittingKey.ts): the same, also when the start was never confirmed */
        sitting_key?: string
      }
    >({
      query: ({ courseId, assessmentId, ...body }) => ({
        url: `/api/courses/${courseId}/assessments/${assessmentId}/submit/`,
        method: 'POST',
        body,
      }),
      // a submitted attempt changes this exam's last result / attempts left and the course outline's done mark
      // (one that did not get through changed nothing: no extra reads while the server is in trouble. A refusal does read
      // again: the exam was perhaps handed in from another tab)
      invalidatesTags: (_r, error, { courseId, assessmentId }) => error && !isRefusal(error) ? [] : [
        { type: 'Assessment', id: `${courseId}-${assessmentId}` },
        { type: 'CourseModule', id: courseId },
      ],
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
  useLazyGetVStreamTicketQuery,
  useSetLectureDoneMutation, useSendWatchBeatMutation,
  useGetAssessmentDirectQuery,
  useGetAssessmentQuery,
  useStartAssessmentMutation,
  useSubmitAssessmentMutation,
} = coursesApi;
