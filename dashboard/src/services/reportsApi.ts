import { baseApi } from "./baseApi";
import type { DashboardStats, BehaviorEvent, BehaviorSession, PaginatedResponse } from "@/types";

/** GET /api/dashboard/overview/ — role-gated blocks (missing key = the role can't see it). */
/** A staff-home KPI: this period, the period before, one value per day for the last 14 days. */
export interface Kpi { value: number; previous: number; series: number[] }

export interface OverviewData {
  attention: {
    pending_students?: { count: number; items: { user_id: number; name: string; track: string; since: string }[] };
    pending_grading?: { count: number; oldest_days: number | null; items: { attempt_id: number; user_id: number; title: string; name: string | null; since: string }[] };
    /** `count` = orders awaiting activation (every unpaid order); `with_proof` = proofs to review, what staff must act
     *  on (the Orders nav badge). One backend definition each: payments/queries.py. */
    pending_orders?: { count: number; amount: number; oldest: string | null; with_proof?: number };
    at_risk?: { count: number; items: { user_id: number; name: string | null; reasons: string[] }[] };
    violations?: { count: number; download_attempts: number; students: number };
  };
  today: Partial<Record<"active_students" | "online_now" | "lectures_started" | "exam_submissions" | "new_students"
    | "revenue_month" | "paid_orders_month", number>>;
  trend?: { date: string; active_students: number }[];
  /** staff home (design fix plan PR 13); each present only for a role that may see its data */
  kpis?: Partial<Record<"active_students" | "new_students" | "paid_orders_month" | "revenue_month", Kpi>>;
  lecture_views?: { date: string; views: number }[];
  completion?: { course_id: number; title: string; students: number; completion_pct: number }[];
  feed: { type: string; at: string; user_id: number; user_erased?: boolean; name: string | null; title?: string; pct?: number;
    attempt_id?: number; pending?: boolean; amount?: number; reference?: string }[];
}

export const reportsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOverview: build.query<OverviewData, void>({
      query: () => "dashboard/overview/",
      providesTags: ["Report", "Student"],
    }),
    getDashboardStats: build.query<DashboardStats, void>({
      query: () => "dashboard/stats/",
      providesTags: ["Report"],
    }),
    getBehaviorSessions: build.query<PaginatedResponse<BehaviorSession>, { page?: number; user?: number; search?: string }>({
      query: ({ page = 1, user, search }) => ({
        url: "dashboard/behavior/sessions/",
        params: { page, user, search },
      }),
      providesTags: ["Behavior"],
    }),
    getBehaviorEvents: build.query<PaginatedResponse<BehaviorEvent>, { page?: number; user?: number; session?: string; event_type?: string; group?: string; search?: string; hide_noise?: number }>({
      query: (params) => ({
        url: "dashboard/behavior/events/",
        params,
      }),
      providesTags: ["Behavior"],
    }),
    getIdleReport: build.query<PaginatedResponse<{ user: number; phone: string; total_idle: number; sessions: number }>, { page: number }>({
      query: ({ page }) => ({ url: "dashboard/reports/idle/", params: { page } }),
      providesTags: ["Report"],
    }),
    getAvgExamTime: build.query<PaginatedResponse<{ assessment_id: number; title: string; avg_time: number; count: number }>, { page: number }>({
      query: ({ page }) => ({ url: "dashboard/reports/exam-time/", params: { page } }),
      providesTags: ["Report"],
    }),
    getWatchTimeReport: build.query<PaginatedResponse<{ user: number; phone: string; total_watch: number }>, { page: number }>({
      query: ({ page }) => ({ url: "dashboard/reports/watch-time/", params: { page } }),
      providesTags: ["Report"],
    }),
  }),
});

export const {
  useGetDashboardStatsQuery,
  useGetOverviewQuery,
  useGetBehaviorSessionsQuery,
  useGetBehaviorEventsQuery,
  useGetIdleReportQuery,
  useGetAvgExamTimeQuery,
  useGetWatchTimeReportQuery,
} = reportsApi;
