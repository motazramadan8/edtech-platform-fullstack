import { baseApi } from "./baseApi";

/**
 * AI Speaking Reviewer, staff side (docs: wt/AI_SPEAKING_LMS_CONTRACT.md). Every endpoint answers 404 while the
 * signed feature `ai_speaking` is off, and every screen that calls them is drawn only with the feature on
 * (useFeature("ai_speaking")), so with the feature off nothing here is ever called.
 *
 * Shapes marked "assumed" are not pinned by the contract yet (the backend track builds them in parallel) and are
 * to be confirmed when it lands; everything else follows the contract.
 */

export const CRITERIA = ["accuracy", "fluency", "completeness"] as const;
export type Criterion = (typeof CRITERIA)[number];
export type CriteriaPoints = Record<Criterion, number>;

/** What the teacher does when a student runs out of minutes during an exam (owner, 22 Dec 17:38). */
export type OutOfMinutesPolicy = "remove_from_total" | "zero" | "teacher_decides";

export interface SpeakingSettings {
  default_student_minutes: number;
  show_usage_page: boolean;
  out_of_minutes_policy: OutOfMinutesPolicy;
}

/** GET dashboard/speaking/pool/: the client's monthly pool and where it stands. */
export interface SpeakingPool {
  total_minutes: number;
  used_minutes: number;
  remaining_minutes: number;
  /** the next renewal day, ISO date */
  renews_on: string;
  /** students the default allowance is multiplied by in the "20 min × 1,000 students" line (assumed) */
  students_count?: number;
}

export interface SpeakingStudentRow {
  user_id: number;
  name: string;
  used_minutes: number;
  limit_minutes: number;
  /** the student's own limit differs from the default */
  has_extra?: boolean;
  /** Speaking is paused for this student (used all of the limit) */
  paused: boolean;
}

export interface SpeakingPack { id: string | number; minutes: number; price: string; currency: string }
export interface SpeakingExtraRequest { id: number; minutes: number; note?: string; status: "pending" | "approved" | "rejected"; requested_at: string }

/** GET dashboard/speaking/estimate/?exclude=<question>: totals of the Speaking questions already in use (assumed). */
export interface SpeakingEstimate { questions: number; seconds_per_student: number; default_student_minutes?: number }

/** The per-answer review payload of a SPEAKING answer (contract: the attempt review gains it per SPEAKING answer). */
export interface SpeakingWordError { word: string; message: string; criterion: Criterion }
export interface SpeakingNeighbor { user_id: number; attempt_id: number; record_id: number }
export interface SpeakingReview {
  /** proxied, signed, staff-only */
  audio_url: string | null;
  duration_seconds: number | null;
  transcript: string;
  reference_text: string;
  /** reference words the reviewer did not hear clearly, lower-case */
  unclear_words: string[];
  word_errors: SpeakingWordError[];
  /** the short Arabic evaluation the student sees */
  evaluation: string;
  criteria_max: CriteriaPoints;
  /** the AI's points per criterion */
  ai_points: CriteriaPoints;
  /** the teacher's override, when there is one */
  override_points: CriteriaPoints | null;
  teacher_note: string;
  attempt_no: number;
  max_attempts: number;
  /** every attempt of the student at this question: points (null = not used yet) */
  attempts: { attempt_no: number; points: number | null }[];
  seconds_used: number;
  /** assessment position (assumed): "Exam 3 · Question 2 of 5" */
  assessment_title: string;
  question_no: number;
  question_count: number;
  /** policy teacher_decides and the student ran out: the teacher has not decided yet (assumed) */
  needs_decision: boolean;
  decision: "remove_from_total" | "zero" | null;
  prev: SpeakingNeighbor | null;
  next: SpeakingNeighbor | null;
}

export const speakingApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getSpeakingSettings: build.query<SpeakingSettings, void>({
      query: () => "dashboard/speaking/settings/",
      providesTags: ["Speaking"],
    }),
    updateSpeakingSettings: build.mutation<SpeakingSettings, Partial<SpeakingSettings>>({
      query: (body) => ({ url: "dashboard/speaking/settings/", method: "PUT", body }),
      invalidatesTags: ["Speaking"],
    }),
    getSpeakingPool: build.query<SpeakingPool, void>({
      query: () => "dashboard/speaking/pool/",
      providesTags: ["Speaking"],
    }),
    listSpeakingStudents: build.query<SpeakingStudentRow[], { search?: string } | void>({
      query: (params) => ({ url: "dashboard/speaking/students/", params: params ?? undefined }),
      providesTags: ["Speaking"],
    }),
    setSpeakingStudentLimit: build.mutation<SpeakingStudentRow, { userId: number; minutes: number }>({
      query: ({ userId, minutes }) => ({ url: `dashboard/speaking/students/${userId}/limit/`, method: "PUT", body: { minutes } }),
      invalidatesTags: ["Speaking"],
    }),
    getSpeakingPacks: build.query<SpeakingPack[], void>({
      query: () => "dashboard/speaking/packs/",
    }),
    listSpeakingExtraRequests: build.query<SpeakingExtraRequest[], void>({
      query: () => "dashboard/speaking/extra-requests/",
      providesTags: ["Speaking"],
    }),
    createSpeakingExtraRequest: build.mutation<SpeakingExtraRequest, { minutes: number; note?: string }>({
      query: (body) => ({ url: "dashboard/speaking/extra-requests/", method: "POST", body }),
      invalidatesTags: ["Speaking"],
    }),
    getSpeakingEstimate: build.query<SpeakingEstimate, { exclude?: number } | void>({
      query: (params) => ({ url: "dashboard/speaking/estimate/", params: params ?? undefined }),
    }),
    /** The teacher's points per criterion and a note for the student (assumed route; an AnswerReview by a person wins). */
    overrideSpeakingAnswer: build.mutation<SpeakingReview, { attemptId: number; recordId: number; points: CriteriaPoints; note: string }>({
      query: ({ attemptId, recordId, points, note }) => ({
        url: `dashboard/speaking/attempts/${attemptId}/answers/${recordId}/override/`, method: "POST", body: { criteria_points: points, note },
      }),
      invalidatesTags: ["Speaking"],
    }),
    /** Policy teacher_decides: how this answer counts for this attempt (assumed route). */
    decideSpeakingAnswer: build.mutation<SpeakingReview, { attemptId: number; recordId: number; decision: "remove_from_total" | "zero" }>({
      query: ({ attemptId, recordId, decision }) => ({
        url: `dashboard/speaking/attempts/${attemptId}/answers/${recordId}/decision/`, method: "POST", body: { decision },
      }),
      invalidatesTags: ["Speaking"],
    }),
  }),
});

export const {
  useGetSpeakingSettingsQuery, useUpdateSpeakingSettingsMutation, useGetSpeakingPoolQuery, useListSpeakingStudentsQuery,
  useSetSpeakingStudentLimitMutation, useGetSpeakingPacksQuery, useListSpeakingExtraRequestsQuery,
  useCreateSpeakingExtraRequestMutation, useGetSpeakingEstimateQuery, useOverrideSpeakingAnswerMutation, useDecideSpeakingAnswerMutation,
} = speakingApi;
