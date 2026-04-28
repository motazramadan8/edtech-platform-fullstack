import { baseApi } from "./baseApi";
import type { DashboardStats, BehaviorEvent, BehaviorSession, PaginatedResponse } from "@/types";

export const reportsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getDashboardStats: build.query<DashboardStats, void>({
      query: () => "dashboard/stats/",
      providesTags: ["Report"],
    }),
    getBehaviorSessions: build.query<PaginatedResponse<BehaviorSession>, { page?: number; user?: number }>({
      query: ({ page = 1, user }) => ({
        url: "dashboard/behavior/sessions/",
        params: { page, user },
      }),
      providesTags: ["Behavior"],
    }),
    getBehaviorEvents: build.query<PaginatedResponse<BehaviorEvent>, { page?: number; user?: number; session?: string; event_type?: string }>({
      query: (params) => ({
        url: "dashboard/behavior/events/",
        params,
      }),
      providesTags: ["Behavior"],
    }),
    getIdleReport: build.query<{ results: Array<{ user: number; phone: string; total_idle: number; sessions: number }> }, void>({
      query: () => "dashboard/reports/idle/",
      providesTags: ["Report"],
    }),
    getAvgExamTime: build.query<{ results: Array<{ assessment_id: number; title: string; avg_time: number; count: number }> }, void>({
      query: () => "dashboard/reports/exam-time/",
      providesTags: ["Report"],
    }),
    getWatchTimeReport: build.query<{ results: Array<{ user: number; phone: string; total_watch: number }> }, void>({
      query: () => "dashboard/reports/watch-time/",
      providesTags: ["Report"],
    }),
  }),
});

export const {
  useGetDashboardStatsQuery,
  useGetBehaviorSessionsQuery,
  useGetBehaviorEventsQuery,
  useGetIdleReportQuery,
  useGetAvgExamTimeQuery,
  useGetWatchTimeReportQuery,
} = reportsApi;
