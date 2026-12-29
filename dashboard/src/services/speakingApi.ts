import { baseApi } from "./baseApi";

/**
 * AI Speaking Reviewer, staff side. The shapes are the real ones of the backend (backend/speaking/views.py,
 * services.py, docs/AI_SPEAKING_LMS.md). Every endpoint answers 404 while the signed feature `ai_speaking` is off, and
 * every screen that calls them is drawn only with the feature on (useFeature("ai_speaking")), so with the feature off
 * nothing here is ever called. Minutes may be null while the reviewer service has no value yet.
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
  /** PUT only: whether the new default reached the reviewer service (the LMS value is a display copy) */
  allowance_synced?: boolean | null;
}

/** GET dashboard/speaking/pool/: the client's pool this cycle (limit = the monthly pool). */
export interface SpeakingPool {
  limit_minutes: number | null;
  used_minutes: number | null;
  remaining_minutes: number | null;
  /** the next renewal day, ISO date, or null */
  resets_on: string | null;
}

/** One row of GET dashboard/speaking/students/?search=&page= (students who recorded, or who match the search). */
export interface SpeakingStudentRow {
  user_id: number;
  name: string;
  used_minutes: number | null;
  limit_minutes: number | null;
  remaining_minutes: number | null;
}
export interface SpeakingStudentsPage { count: number; page: number; total_pages: number; results: SpeakingStudentRow[] }

/** GET dashboard/speaking/packs/ -> { results }: id and price are null until Khatwa sets packs for this academy. */
export interface SpeakingPack { id?: string | null; minutes: number; price_usd: number | string | null }
/** GET/POST dashboard/speaking/extra-requests/: `ms` is the requested time in milliseconds. */
export interface SpeakingExtraRequest {
  id: string; ms: number; status: string; note: string; cycle_start: string | null; created_at: string; decided_at: string | null;
}

/** GET dashboard/speaking/courses/<id>/estimate/ */
export interface SpeakingEstimate { questions: number; minutes_per_student: number }

/**
 * A SPEAKING record's `speaking` object inside the staff attempt review (enrich_records). Points are decimal strings.
 * A record without a recording carries only recording_id null plus minutes_used_up / policy / skipped.
 */
export interface SpeakingWordError {
  word: string; type?: string; index?: number;
  /** a short Arabic note saying what to fix in the word, shown under the type when the service sends one */
  explanation?: string;
}
/** One slot of `attempts` (1..max_attempts, as the backend sends it): an unused slot has status/score null and `used: false`. */
export interface SpeakingAttemptRow {
  attempt_no: number; recording_id: number | null; status: "pending" | "ready" | "failed" | null;
  score: string | null; max_score: string | null; used: boolean;
}
export type PointsMap = Partial<Record<Criterion, string | number>>;
/** The teacher's decision about an answer whose recording is missing because the student's minutes ran out. */
export type SpeakingDecision = "remove_from_total" | "zero";
export interface SpeakingReview {
  recording_id?: number | null;
  status?: "pending" | "ready" | "failed";
  attempt_no?: number;
  /** proxied, signed, staff-only */
  audio_url?: string;
  transcript?: string;
  word_errors?: SpeakingWordError[];
  /** the AI's points per criterion (ready only) */
  points?: PointsMap;
  max_points?: PointsMap;
  /** the short Arabic evaluation the student sees */
  evaluation?: string;
  /** the teacher's points per criterion, once overridden */
  override_points?: PointsMap | null;
  /** the question's target text (SpeakingConfig) */
  reference_text?: string;
  /** the shown recording's length in seconds (the player falls back to it when the browser cannot read the file's length) */
  duration_seconds?: number;
  max_attempts?: number;
  attempts?: SpeakingAttemptRow[];
  /** seconds of the student's allowance used in this exam run, every speaking question */
  minutes_used_seconds?: number;
  /** the answer has no recording because the student's minutes ran out at submit (any policy) */
  minutes_ran_out?: boolean;
  minutes_used_up?: boolean;
  policy?: OutOfMinutesPolicy;
  skipped?: boolean;
  /** set once the teacher decided (grade call `speaking_decision`); `original_marks` only for remove_from_total */
  decision?: SpeakingDecision;
  original_marks?: string;
  /** who (user id and display name) and when (ISO time), staff only; the first decision's stamp stays when the same one is re-sent */
  decided_by?: number | null;
  decided_by_name?: string | null;
  decided_at?: string | null;
}

/** The correct pronunciation of a question (flag pronunciation_reference; backend/speaking/guide_views.py). */
export type GuideMark = "short_pause" | "long_pause" | "link" | "end";
export interface GuideNote { index: number; hint?: string; ipa?: string; syllables?: string[]; stress?: number }
export interface GuideRhythm { marks: { after: number; mark: GuideMark }[]; notes: GuideNote[]; count_in_fluency: boolean }
export type GuideShowWhen = "BEFORE" | "RESULT" | "WITH_DETAILS";
export interface PronunciationGuide {
  words: string[]; rhythm: GuideRhythm; show_when: GuideShowWhen;
  /** the text changed since the marks / the recording were made: students do not see them until they are done again */
  stale: boolean; audio_stale: boolean;
  audio_url: string | null; audio_seconds: number | null; updated_at: string | null;
  /** the teacher saying single words, by the word in small letters without punctuation */
  word_audio: Record<string, { url: string; seconds: number }>;
}

/** GET dashboard/speaking/locales/: the languages a question can be assessed in (the reviewer service's list, native names). */
export interface SpeakingLocale { code: string; native_name: string; label: string }
export interface SpeakingLocales { default: string; results: SpeakingLocale[] }

export const speakingApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getPronunciationGuide: build.query<PronunciationGuide, number>({
      query: (id) => `dashboard/speaking/questions/${id}/guide/`, providesTags: ["Speaking"],
    }),
    savePronunciationGuide: build.mutation<PronunciationGuide, { id: number; rhythm: GuideRhythm; show_when: GuideShowWhen }>({
      query: ({ id, ...body }) => ({ url: `dashboard/speaking/questions/${id}/guide/`, method: "PUT", body }), invalidatesTags: ["Speaking"],
    }),
    uploadGuideAudio: build.mutation<PronunciationGuide, { id: number; audio: Blob }>({
      query: ({ id, audio }) => {
        const body = new FormData();
        body.append("audio", audio, "model.wav");
        return { url: `dashboard/speaking/questions/${id}/guide/audio/`, method: "POST", body };
      },
      invalidatesTags: ["Speaking"],
    }),
    uploadGuideWord: build.mutation<PronunciationGuide, { id: number; word: string; audio: Blob }>({
      query: ({ id, word, audio }) => {
        const body = new FormData();
        body.append("word", word);
        body.append("audio", audio, "word.wav");
        return { url: `dashboard/speaking/questions/${id}/guide/word/`, method: "POST", body };
      },
      invalidatesTags: ["Speaking"],
    }),
    deleteGuideWord: build.mutation<PronunciationGuide, { id: number; word: string }>({
      query: ({ id, word }) => ({ url: `dashboard/speaking/questions/${id}/guide/word/?word=${encodeURIComponent(word)}`, method: "DELETE" }), invalidatesTags: ["Speaking"],
    }),
    deleteGuideAudio: build.mutation<PronunciationGuide, number>({
      query: (id) => ({ url: `dashboard/speaking/questions/${id}/guide/audio/`, method: "DELETE" }), invalidatesTags: ["Speaking"],
    }),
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
    listSpeakingStudents: build.query<SpeakingStudentsPage, { search?: string; page?: number } | void>({
      query: (params) => ({ url: "dashboard/speaking/students/", params: params ?? undefined }),
      providesTags: ["Speaking"],
    }),
    setSpeakingStudentLimit: build.mutation<{ user_id: number; limit_minutes: number | null; used_minutes: number | null }, { userId: number; minutes: number }>({
      query: ({ userId, minutes }) => ({ url: `dashboard/speaking/students/${userId}/limit/`, method: "PUT", body: { minutes } }),
      invalidatesTags: ["Speaking"],
    }),
    getSpeakingLocales: build.query<SpeakingLocales, void>({
      query: () => "dashboard/speaking/locales/",
    }),
    getSpeakingPacks: build.query<{ results: SpeakingPack[] }, void>({
      query: () => "dashboard/speaking/packs/",
    }),
    listSpeakingExtraRequests: build.query<{ results: SpeakingExtraRequest[] }, void>({
      query: () => "dashboard/speaking/extra-requests/",
      providesTags: ["Speaking"],
    }),
    createSpeakingExtraRequest: build.mutation<SpeakingExtraRequest, { pack_id?: string; minutes: number; note?: string; key?: string; price_usd?: number | string }>({
      query: (body) => ({ url: "dashboard/speaking/extra-requests/", method: "POST", body }),
      invalidatesTags: ["Speaking"],
    }),
    getSpeakingEstimate: build.query<SpeakingEstimate, number>({
      query: (courseId) => `dashboard/speaking/courses/${courseId}/estimate/`,
    }),
  }),
});

export const {
  useGetSpeakingSettingsQuery, useUpdateSpeakingSettingsMutation, useGetSpeakingPoolQuery, useListSpeakingStudentsQuery,
  useSetSpeakingStudentLimitMutation, useGetSpeakingPacksQuery, useGetSpeakingLocalesQuery, useListSpeakingExtraRequestsQuery,
  useCreateSpeakingExtraRequestMutation, useGetSpeakingEstimateQuery,
  useGetPronunciationGuideQuery, useSavePronunciationGuideMutation, useUploadGuideAudioMutation, useDeleteGuideAudioMutation,
  useUploadGuideWordMutation, useDeleteGuideWordMutation,
} = speakingApi;
