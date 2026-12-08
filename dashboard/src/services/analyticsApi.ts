import { baseApi } from "./baseApi";
import type { PaginatedResponse } from "@/types";

/* Types mirror backend dashboard_api/reports_views.py */
export interface Kpi { value: number | null; previous: number | null; change_pct: number | null }
export type KpiKey = "active_students" | "new_students" | "lectures_started" | "watch_hours" | "exam_submissions"
  | "avg_grade" | "pending_grading" | "violations";

export interface DayPoint {
  date: string;
  active_students?: number;
  lectures_started?: number;
  watch_minutes?: number;
  exam_submissions?: number;
}

export interface OverviewReport {
  days: number;
  course: number | null;
  kpis: Partial<Record<KpiKey, Kpi>>;
  series: DayPoint[];
  heatmap: { weekday: number; hour: number; count: number }[] | null;
}

export type RiskReason = "inactive" | "low_grade" | "low_completion" | "violations";
export interface AtRiskRow {
  user_id: number;
  name: string | null;
  phone: string | null;
  reasons: RiskReason[];
  last_active: string | null;
  days_inactive: number | null;
  /** Both absent while the exams module is off for this client (as the low-grade reason). */
  avg_grade?: number | null;
  exams?: number;
  completion_pct: number | null;
  courses: number;
  /** Absent while the student_tracking module is off for this client (as the violations reason). */
  violations?: number;
  download_attempts?: number;
}
export interface AtRiskReport extends PaginatedResponse<AtRiskRow> {
  /** One count per reason the server can report (no `low_grade` while exams is off, no `violations` while
   *  student_tracking is off). */
  summary: Partial<Record<RiskReason, number>>;
  thresholds: { inactive_days: number; low_grade?: number; low_completion: number; completion_grace_days: number; violations?: number };
}

export interface CourseRow {
  course_id: number;
  title: string;
  is_active: boolean;
  lectures: number;
  enrolled: number;
  active_learners: number;
  avg_completion: number | null;
  finished: number;
  lectures_started: number;
  /** Absent while the student_tracking module is off for this client. */
  watch_hours?: number;
  /** Both absent while the exams module is off for this client. */
  exam_submissions?: number;
  avg_grade?: number | null;
}

export interface LectureFunnelRow {
  position: number;
  lecture_id: number;
  title: string;
  module: string | null;
  students: number;
  reach_pct: number | null;
  opens: number;
  opened_in_period: number;
  /** Both absent while the student_tracking module is off for this client. */
  completed_video?: number;
  avg_watch_minutes?: number | null;
}

export interface ExamRow {
  assessment_id: number;
  title: string;
  type: string;
  attempts: number;
  students: number;
  avg_grade: number | null;
  pass_rate: number | null;
  avg_minutes: number;
  pending: number;
}
export interface ExamsReport {
  days: number;
  assessment: number | null;
  pass_mark: number;
  totals: { attempts: number; students: number; avg_grade: number | null; pending: number };
  results: ExamRow[];
  /** with `?page=` only: the table is that page of `count` rows (totals and charts still cover every row) */
  count?: number;
  page?: number;
  distribution: { range: string; from: number; count: number }[];
  hardest_questions: { question_id: number; text: string; type: string; topic: string | null; answered: number; correct_pct: number; score_pct: number }[];
}

export interface OffenderRow {
  user_id: number;
  name: string | null;
  phone: string | null;
  total: number;
  by_type: Record<string, number>;
  last_at: string;
}
export interface IntegrityReport extends PaginatedResponse<OffenderRow> {
  days: number;
  types: string[];
  by_type: Record<string, number>;
  daily: ({ date: string } & Record<string, number | string>)[];
}

type Window = { days: number; course?: number };

export const analyticsApi = baseApi
  .enhanceEndpoints({ addTagTypes: ["Analytics"] })
  .injectEndpoints({
    endpoints: (build) => ({
      getOverviewReport: build.query<OverviewReport, Window>({
        query: (params) => ({ url: "dashboard/reports/overview/", params }),
        providesTags: ["Analytics"],
      }),
      getAtRiskReport: build.query<AtRiskReport, { page: number; reason?: string; search?: string; course?: number }>({
        query: (params) => ({ url: "dashboard/reports/at-risk/", params }),
        providesTags: ["Analytics"],
      }),
      /** `page` (v2): the table pages on the server; without it every row, as the current page reads it. */
      getCoursesReport: build.query<{ days: number; results: CourseRow[]; count?: number; page?: number }, Window & { page?: number }>({
        query: (params) => ({ url: "dashboard/reports/courses/", params }),
        providesTags: ["Analytics"],
      }),
      getCourseLecturesReport: build.query<{ course_id: number; title: string; enrolled: number; results: LectureFunnelRow[] }, { course: number; days: number }>({
        query: ({ course, days }) => ({ url: `dashboard/reports/courses/${course}/lectures/`, params: { days } }),
        providesTags: ["Analytics"],
      }),
      getExamsReport: build.query<ExamsReport, Window & { assessment?: number; page?: number }>({
        query: (params) => ({ url: "dashboard/reports/exams/", params }),
        providesTags: ["Analytics"],
      }),
      getIntegrityReport: build.query<IntegrityReport, { days: number; page: number; search?: string }>({
        query: (params) => ({ url: "dashboard/reports/integrity/", params }),
        providesTags: ["Analytics"],
      }),
    }),
  });

export const {
  useGetOverviewReportQuery,
  useGetAtRiskReportQuery,
  useGetCoursesReportQuery,
  useGetCourseLecturesReportQuery,
  useGetExamsReportQuery,
  useGetIntegrityReportQuery,
} = analyticsApi;
