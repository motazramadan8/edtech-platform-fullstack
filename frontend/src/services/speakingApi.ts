import type { PronunciationGuide, SpeakingPauses } from '@/types/api'
import { baseApi } from './baseApi'

/**
 * AI Speaking Reviewer, student side (feature `ai_speaking`; contract wt/AI_SPEAKING_LMS_CONTRACT.md). The LMS
 * backend is the only place audio goes: it forwards to the reviewer service. Nothing here talks to anything else.
 */

export type RecordingStatus = 'pending' | 'ready' | 'failed'

/** Points per criterion, as strings (backend speaking/services.py recording_payload). */
export type SpeakingPoints = Partial<Record<'accuracy' | 'fluency' | 'completeness', string>>

/** A wrong word: `index` is its place in the reference text, `explanation` the reviewer's Arabic text about it. */
export interface SpeakingWordError { word: string; type?: string; index?: number; explanation?: string }

/** The real recording payload. The result fields are present only when `status` is `ready`. */
export interface SpeakingRecording {
  id: number
  status: RecordingStatus
  attempt_no: number
  recording_seconds: number | null
  created_at: string
  attempts_left?: number
  /** marked, but the exam's answer details are not open yet: no result fields */
  details_hidden?: boolean
  points?: SpeakingPoints
  total_points?: string
  max_points?: string
  /** the short Arabic evaluation written for the student */
  evaluation?: string
  transcript?: string
  word_errors?: SpeakingWordError[]
  /** how the sentence is read well, when the teacher shows it with the result */
  guide?: PronunciationGuide
  pauses?: SpeakingPauses
  /** why a failed recording failed */
  error?: string
}

export interface SpeakingRecordingRef {
  courseId: number
  assessmentId: number
  questionId: number
}

export interface SpeakingUsage {
  /** null when the reviewer service did not report the figure (backend `_minutes`) */
  used_minutes: number | null
  remaining_minutes: number | null
  allowance_minutes: number | null
  /** no recording is accepted now: the student's minutes or the academy's pool are used up (absent: an older server) */
  minutes_used_up?: boolean
  /** ISO date the allowance renews */
  resets_on: string | null
  /** the page shows the table only when the API sends it */
  recent_recordings?: { id: number; question_id: number; exam_title: string; created_at: string; status: RecordingStatus; recording_seconds: number | null }[]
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
      uploadSpeakingRecording: build.mutation<SpeakingRecording, SpeakingRecordingRef & { audio: Blob; filename: string; attemptNo?: number; takeId?: string }>({
        query: ({ audio, filename, attemptNo, takeId, ...ref }) => {
          const body = new FormData()
          body.append('audio', audio, filename)
          // the backend is idempotent per recording: a retry after a lost response must send the SAME take id
          if (takeId) body.append('take_id', takeId)
          if (attemptNo !== undefined) body.append('attempt_no', String(attemptNo))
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
