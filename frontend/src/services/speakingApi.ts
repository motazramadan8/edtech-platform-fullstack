import { baseApi } from './baseApi'

/**
 * AI Speaking Reviewer, student side (feature `ai_speaking`; contract wt/AI_SPEAKING_LMS_CONTRACT.md). The LMS
 * backend is the only place audio goes: it forwards to the reviewer service. Nothing here talks to anything else.
 */

export type RecordingStatus = 'pending' | 'ready' | 'failed'

export interface SpeakingCriterion {
  /** accuracy | fluency | completeness (prosody is not in V1) */
  key: string
  points: number
  max_points: number
}

export interface SpeakingResult {
  criteria: SpeakingCriterion[]
  total: number
  max_total: number
  /** the short Arabic evaluation written for the student */
  evaluation: string
  /** words of the reference text that need practice */
  word_errors?: string[]
}

export interface SpeakingRecording {
  id: number
  status: RecordingStatus
  attempt_no: number
  attempts_left: number
  result?: SpeakingResult | null
}

export interface SpeakingRecordingRef {
  courseId: number
  assessmentId: number
  questionId: number
}

export interface SpeakingUsage {
  used_minutes: number
  remaining_minutes: number
  allowance_minutes: number
  /** ISO date the allowance renews */
  resets_on: string | null
  /** not in the contract yet: the page shows the table only when the API sends it */
  recent_recordings?: { id: number; question_title: string; created_at: string; seconds: number }[]
}

const base = ({ courseId, assessmentId, questionId }: SpeakingRecordingRef) =>
  `/api/courses/${courseId}/assessments/${assessmentId}/speaking/${questionId}/recordings/`

/** The upload's 403 body when the student's minutes are used up. */
export const MINUTES_USED_UP = 'minutes_used_up'

export const speakingApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['SpeakingUsage'] })
  .injectEndpoints({
    endpoints: (build) => ({
      /** 404 while the teacher hides the page: callers treat an error as "no page" (never an alert). */
      getSpeakingUsage: build.query<SpeakingUsage, void>({
        query: () => '/api/students/me/speaking-usage/',
        providesTags: ['SpeakingUsage'],
      }),
      uploadSpeakingRecording: build.mutation<SpeakingRecording, SpeakingRecordingRef & { audio: Blob; filename: string }>({
        query: ({ audio, filename, ...ref }) => {
          const body = new FormData()
          body.append('audio', audio, filename)
          return { url: base(ref), method: 'POST', body }
        },
        invalidatesTags: ['SpeakingUsage'],
      }),
      getSpeakingRecording: build.query<SpeakingRecording, SpeakingRecordingRef & { id: number }>({
        query: ({ id, ...ref }) => `${base(ref)}${id}/`,
      }),
    }),
  })

export const { useGetSpeakingUsageQuery, useUploadSpeakingRecordingMutation, useGetSpeakingRecordingQuery } = speakingApi
