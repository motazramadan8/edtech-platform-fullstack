import { baseApi } from './baseApi'

/** A question as the student sees it before answering: never a correct answer or feedback (backend allow-list). */
export interface CheckpointQuestion {
  id: number
  question_type: 'MCQ' | 'MULTI_SELECT' | 'TRUE_FALSE' | 'SHORT_ANSWER'
  text: string
  image: string | null
  /** the picture's description, "" when staff wrote none */
  image_alt?: string
  max_selections: number | null
  choices: { id: number; text: string; order: number }[]
}

export interface LectureCheckpoint {
  id: number
  at_seconds: number
  on_wrong: 'continue' | 'retry'
  completed: boolean
  attempts: number
  question: CheckpointQuestion
}

export interface LectureChapter { id: number; title: string; start_seconds: number }

export interface CheckpointVerdict {
  verdict: 'correct' | 'wrong' | 'pending_review'
  attempt_number: number
  completed: boolean
  feedback: string
  /** only after a wrong answer under `continue` */
  correct_choice_ids?: number[]
}

export interface InteractiveAttempt { attempt_number: number; is_correct: boolean | null; created_at: string }
export interface InteractiveResultItem {
  checkpoint_id: number
  at_seconds: number
  on_wrong: 'continue' | 'retry'
  question_text: string
  question_type: string
  completed: boolean
  first_try_correct: boolean
  pending_review: boolean
  attempts: InteractiveAttempt[]
}
export interface InteractiveResults {
  summary: { checkpoints: number; completed: number; first_try_correct: number; attempts: number; pending_review: number }
  lectures: { lecture_id: number; lecture_title: string; course_id: number | null; course_title: string | null; items: InteractiveResultItem[] }[]
}

type LectureArgs = { courseId: number; lectureId: number }

/** Lecture chapters and in-video questions (each endpoint 404s unless its signed feature is on). */
export const interactiveApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['LectureCheckpoints', 'InteractiveResults'] })
  .injectEndpoints({
    endpoints: (build) => ({
      getLectureChapters: build.query<LectureChapter[], LectureArgs>({
        query: ({ courseId, lectureId }) => `/api/courses/${courseId}/lectures/${lectureId}/chapters/`,
      }),
      getLectureCheckpoints: build.query<LectureCheckpoint[], LectureArgs>({
        query: ({ courseId, lectureId }) => `/api/courses/${courseId}/lectures/${lectureId}/checkpoints/`,
        providesTags: ['LectureCheckpoints'],
      }),
      answerCheckpoint: build.mutation<CheckpointVerdict, LectureArgs & { checkpointId: number; selected_choice_ids: number[]; text_answer: string }>({
        query: ({ courseId, lectureId, checkpointId, ...body }) => ({
          url: `/api/courses/${courseId}/lectures/${lectureId}/checkpoints/${checkpointId}/answer/`,
          method: 'POST',
          body,
        }),
        invalidatesTags: ['InteractiveResults'],
      }),
      getMyInteractiveResults: build.query<InteractiveResults, void>({
        query: () => '/api/interactive/me/results/',
        providesTags: ['InteractiveResults'],
      }),
    }),
  })

export const {
  useGetLectureChaptersQuery, useGetLectureCheckpointsQuery, useAnswerCheckpointMutation, useGetMyInteractiveResultsQuery,
} = interactiveApi
