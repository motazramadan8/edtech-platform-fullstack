import { baseApi } from './baseApi'
import type { FamilyAttempt, FamilyAttemptDetail, FamilyNote, PaginatedResponse, ParentCourseProgress, ResultsOverview } from '@/types/api'

export interface StudentHomeOverview {
  courses_current: number
  courses_completed: number
  lectures_watched: number
  lectures_total: number
  completion_pct: number
  /** Sessions per weekday; both absent while the student_tracking module is off for this client. */
  this_week?: number[]
  last_week?: number[]
  courses: ParentCourseProgress[]
  /** Absent while the exams module is off for this client. */
  pending_reviews?: number
  latest_results?: FamilyAttempt[]
  shared_notes: number
  // The redesigned home (design fix plan PR 8). Optional: an older API leaves them out and the home shows less.
  first_name?: string
  continue_lecture?: { course_id: number; course_title: string; lecture_id: number; title: string } | null
  /** the course "Continue" names: never one whose access ended (null: none) */
  continue_course_id?: number | null
  todo?: HomeTodo[]
  avg_pct?: number | null
  study_minutes_week?: number
  /** lessons completed: watched or marked done (§24) */
  lessons_completed?: number
}

/** An exam / quiz of an open course the student has not attempted yet ("المطلوب منك"). */
export interface HomeTodo {
  assessment_id: number
  course_id: number
  course_title: string
  title: string
  type: 'EXAM' | 'QUIZ'
  questions: number
}

/** The signed-in student's own exam results, teacher grading and shared notes. */
export const resultsApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['MyResults'] })
  .injectEndpoints({
    endpoints: (build) => ({
      getMyResults: build.query<PaginatedResponse<FamilyAttempt> & { overview?: ResultsOverview; total_pages?: number }, { page: number }>({
        query: (params) => ({ url: '/api/students/me/results/', params }),
        providesTags: ['MyResults'],
      }),
      getMyResult: build.query<FamilyAttemptDetail, number>({
        query: (id) => `/api/students/me/results/${id}/`,
        providesTags: ['MyResults'],
      }),
      // `{ v: 2 }`: the redesigned home asks for its extra keys; the v1 call (no argument) is unchanged.
      getMyOverview: build.query<StudentHomeOverview, { v: 2 } | void>({
        query: (arg) => (arg && arg.v === 2 ? '/api/students/me/overview/?v=2' : '/api/students/me/overview/'),
        providesTags: ['MyResults'],
      }),
      getMyNotes: build.query<PaginatedResponse<FamilyNote>, { page: number }>({
        query: (params) => ({ url: '/api/students/me/notes/', params }),
        providesTags: ['MyResults'],
      }),
    }),
  })

export const { useGetMyResultsQuery, useGetMyResultQuery, useGetMyNotesQuery, useGetMyOverviewQuery } = resultsApi
