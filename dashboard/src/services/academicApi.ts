import { baseApi } from "./baseApi";
import type { PaginatedResponse } from "@/types";
import type { SpeakingReview } from "./speakingApi";

/* ── Types (mirror backend dashboard_api/academic_views.py) ───────────── */
export type ReviewStatus = "AUTO" | "PENDING" | "REVIEWED";
export type Track = "SCHOOL" | "IG" | "ADULT" | null;
export type Outcome = "correct" | "partial" | "wrong" | "pending";

export interface ReviewStudent {
  user_id: number;
  name: string;
  phone: string | null;
  track: Track;
  grade: string | null;
  attempts_count: number;
  pending_count: number;
  last_submitted_at: string | null;
  avg_pct: number | null;
}

export interface AttemptSummary {
  id: number;
  user: number;
  assessment: number;
  assessment_title: string;
  assessment_type: string;
  course: number | null;
  course_title: string | null;
  score: number;
  total_scoreable: number;
  score_pct: number;
  marks_awarded: string | null;
  gradable_marks: string | null;
  total_marks: string | null;
  final_marks: string | null;
  final_pct: number | null;
  grade_pct: number;
  review_status: ReviewStatus;
  pending_count: number;
  duration_seconds: number;
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  /** §12: the server marked the submission late (after the time limit + grace). */
  submitted_late?: boolean;
  /** why it is late: after the time limit, or handed in with no start on record (the time taken is unknown) */
  late_reason?: 'time' | 'no_start' | null;
}

export interface AnswerRecord {
  id: number;
  text: string;
  type: string;
  marks: string;
  marks_awarded: string;
  auto_marks_awarded: string | null;
  teacher_marks: string | null;
  selected_ids: number[];
  correct_ids: number[];
  text_answer: string;
  is_correct: boolean | null;
  choices: { id: number; text: string }[];
  feedback: string;
  needs_review: boolean;
  outcome: Outcome;
  /** a SPEAKING answer's review payload (ai_speaking): audio, transcript, points per criterion, AI evaluation */
  speaking?: SpeakingReview;
}

export interface AttemptDetail extends AttemptSummary {
  student: { user_id: number; name: string; track: Track; phone: string | null };
  teacher_feedback: string;
  records: AnswerRecord[];
  summary: { marks_awarded: string; total_marks: string; pending_count: number; pct: number };
  can_grade: boolean;
}

export interface GradePayload {
  id: number;
  answers: { question_id: number; marks_awarded: string; feedback: string; criteria_points?: Record<string, string>; speaking_decision?: "remove_from_total" | "zero" }[];
  feedback: string;
  finalize: boolean;
}

export interface AccuracyRow { questions: number; correct: number; pct: number }
export interface Mistake {
  attempt_id: number;
  assessment_title: string;
  submitted_at: string;
  question_id: number;
  question: string;
  type: string;
  topic: string | null;
  student_answer: string;
  correct_answer: string | null;
  marks: string;
  marks_awarded: string;
  outcome: Outcome;
  feedback: string;
}

export interface CourseProgress {
  course_id: number;
  title: string;
  lectures_watched: number;
  total_lectures: number;
  completion_pct: number;
  watch_time_minutes: number;
  last_accessed: string | null;
}

export type StudentAction = "approve" | "reject" | "suspend" | "unsuspend" | "reset_password" | "logout_all"
  | "grant_course" | "revoke_course";

export interface StudentProfile {
  user_id: number;
  status: "approved" | "pending" | "rejected" | "suspended";
  suspension_reason: string;
  /** actions this staff member may run (the server re-checks every one) */
  actions: Record<StudentAction, boolean>;
  grantable_courses?: { id: number; title: string; price: string }[];
  profile_id: number | null;
  track: Track;
  name: string;
  account: { phone_number: string | null; is_active: boolean; is_suspended: boolean; date_joined: string; last_login: string | null };
  personal: Record<string, string | number | boolean | null>;
  contact: Record<string, string | null> | null;
  parents: { relation: string; phone: string; last_login: string | null }[] | null;
  enrollments: { course_id: number; title: string; source: string; since: string }[];
  permissions: { contact: boolean; exams: boolean; activity: boolean; notes: boolean; add_note: boolean; grade: boolean; manage_all_notes: boolean };
  progress?: { courses: CourseProgress[]; lectures_watched: number; lectures_total: number; total_watch_time_minutes: number };
  activity?: {
    last_login: string | null;
    total_sessions: number;
    avg_session_duration_minutes: number;
    weekly_activity: { date: string; sessions: number; page_views: number }[];
    activity_by_hour: { hour: number; event_count: number }[];
    most_active_hour: number | null;
    active_days_30: number;
    recent_sessions: { started_at: string; ended_at: string | null; page_views: number; total_idle_seconds: number; duration_minutes: number | null }[];
  };
  exams?: {
    history: AttemptSummary[];
    total_attempts: number;
    pending_reviews: number;
    avg_pct: number | null;
    best_pct: number | null;
    worst_pct: number | null;
    trend: { attempt_id: number; title: string; submitted_at: string; pct: number }[];
    by_topic: (AccuracyRow & { topic: string | null })[];
    by_question_type: (AccuracyRow & { type: string | null })[];
    by_assessment_type: (AccuracyRow & { assessment_type: string | null })[];
    weaknesses: (AccuracyRow & { topic: string })[];
    strengths: (AccuracyRow & { topic: string })[];
    mistakes: Mistake[];
  };
  notes_count?: number;
  /** active note categories (Settings → Note categories) */
  note_categories?: NoteCategoryOption[];
  overview: {
    courses: number;
    completion_pct: number | null;
    avg_exam_pct: number | null;
    exams_taken: number | null;
    pending_reviews: number | null;
    active_days_30: number | null;
    last_login: string | null;
  };
}

export interface NoteCategoryOption { id: number; name_ar: string; name_en: string }
export interface StudentNote {
  id: number;
  student: number;
  category: number | null;
  category_name_ar: string | null;
  category_name_en: string | null;
  body: string;
  /** shown to the student and parents (My results / parent dashboard) */
  visible_to_family: boolean;
  author: number | null;
  author_name: string | null;
  created_at: string;
  updated_at: string;
  can_edit: boolean;
}

/* ── Endpoints ───────────────────────────────────────────────────────── */
export const academicApi = baseApi
  .enhanceEndpoints({ addTagTypes: ["ExamReview", "StudentProfile", "StudentNote"] })
  .injectEndpoints({
    endpoints: (build) => ({
      getReviewStudents: build.query<PaginatedResponse<ReviewStudent>, { page: number; search?: string; status?: string }>({
        query: (params) => ({ url: "dashboard/exam-review/students/", params }),
        providesTags: ["ExamReview"],
      }),
      getStudentAttempts: build.query<PaginatedResponse<AttemptSummary>, { user: number; page: number; status?: string }>({
        query: (params) => ({ url: "dashboard/exam-review/attempts/", params }),
        providesTags: ["ExamReview"],
      }),
      getAttempt: build.query<AttemptDetail, number>({
        query: (id) => `dashboard/exam-review/attempts/${id}/`,
        providesTags: (_r, _e, id) => [{ type: "ExamReview", id }],
      }),
      gradeAttempt: build.mutation<AttemptDetail, GradePayload>({
        query: ({ id, ...body }) => ({ url: `dashboard/exam-review/attempts/${id}/grade/`, method: "POST", body }),
        invalidatesTags: ["ExamReview", "StudentProfile"],
      }),
      getStudentProfile: build.query<StudentProfile, number>({
        query: (userId) => `dashboard/student-profiles/${userId}/`,
        providesTags: (_r, _e, id) => [{ type: "StudentProfile", id }],
      }),
      studentAction: build.mutation<{ action: StudentAction; temporary_password?: string },
        { userId: number; action: StudentAction; reason?: string; course?: number }>({
        query: ({ userId, ...body }) => ({ url: `dashboard/student-profiles/${userId}/actions/`, method: "POST", body }),
        invalidatesTags: ["StudentProfile", "ExamReview", "Student"],
      }),
      /** Staff reset a student's password (students.reset_password on the student's track). The answer carries the
       *  password ONCE: read it, then reset() the mutation so neither the answer nor a typed password stays in the
       *  store. <userId> is the student's user id, as in getStudentProfile. */
      resetStudentPassword: build.mutation<{ temporary_password: string },
        { userId: number } & ({ generate: true } | { password: string })>({
        query: ({ userId, ...body }) => ({ url: `dashboard/students/${userId}/reset-password/`, method: "POST", body }),
        invalidatesTags: (_r, _e, { userId }) => [{ type: "StudentProfile", id: userId }],
      }),
      getStudentNotes: build.query<PaginatedResponse<StudentNote>, { student: number; page: number }>({
        query: (params) => ({ url: "dashboard/student-notes/", params }),
        providesTags: ["StudentNote"],
      }),
      createStudentNote: build.mutation<StudentNote, { student: number; category: number | null; body: string; visible_to_family: boolean }>({
        query: (body) => ({ url: "dashboard/student-notes/", method: "POST", body }),
        invalidatesTags: ["StudentNote", "StudentProfile"],
      }),
      updateStudentNote: build.mutation<StudentNote, { id: number; category?: number; body?: string; visible_to_family?: boolean }>({
        query: ({ id, ...body }) => ({ url: `dashboard/student-notes/${id}/`, method: "PATCH", body }),
        invalidatesTags: ["StudentNote"],
      }),
      deleteStudentNote: build.mutation<void, number>({
        query: (id) => ({ url: `dashboard/student-notes/${id}/`, method: "DELETE" }),
        invalidatesTags: ["StudentNote", "StudentProfile"],
      }),
    }),
  });

export const {
  useGetReviewStudentsQuery,
  useGetStudentAttemptsQuery,
  useGetAttemptQuery,
  useGradeAttemptMutation,
  useGetStudentProfileQuery,
  useStudentActionMutation,
  useResetStudentPasswordMutation,
  useGetStudentNotesQuery,
  useCreateStudentNoteMutation,
  useUpdateStudentNoteMutation,
  useDeleteStudentNoteMutation,
} = academicApi;

/** First readable message from a DRF error response. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: unknown })?.data;
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (typeof data === "object") {
    for (const v of Object.values(data as Record<string, unknown>)) {
      if (typeof v === "string") return v;
      if (Array.isArray(v) && typeof v[0] === "string") return v[0];
    }
  }
  return fallback;
}
