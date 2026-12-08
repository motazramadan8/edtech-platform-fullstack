import { baseApi } from "./baseApi";

/**
 * GET /api/dashboard/search/?q= — the v2 staff home header search (students, courses, orders in one call).
 *
 * A section is present only when the signed-in staff member may read it: an absent key means "no access",
 * `{ count: 0, items: [] }` means "no matches". Each section has at most 5 items; `count` is every match.
 * Queries shorter than SEARCH_MIN_CHARS come back with empty sections, so callers should skip them.
 */
export const SEARCH_MIN_CHARS = 2;

interface SearchItemBase {
  id: number;
  title: string;
  /** One secondary line, or null when the UI words it from the item's own fields. */
  subtitle: string | null;
  /** The staff-app route this row opens. */
  path: string;
}

export interface StudentSearchItem extends SearchItemBase {
  /** The student's user id (the profile route is by user id). */
  id: number;
  profile_id: number;
  track: "SCHOOL" | "IG" | "ADULT";
}

export interface CourseSearchItem extends SearchItemBase {
  is_active: boolean;
  enrollment_count: number;
}

export interface OrderSearchItem extends SearchItemBase {
  status: string;
  status_display: string;
  total_amount: number;
  created_at: string;
}

export interface SearchSection<T> {
  count: number;
  items: T[];
}

export interface DashboardSearchResult {
  q: string;
  students?: SearchSection<StudentSearchItem>;
  courses?: SearchSection<CourseSearchItem>;
  orders?: SearchSection<OrderSearchItem>;
}

export const searchApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    dashboardSearch: build.query<DashboardSearchResult, string>({
      query: (q) => ({ url: "dashboard/search/", params: { q: q.trim() } }),
      keepUnusedDataFor: 30,
    }),
  }),
});

export const { useDashboardSearchQuery } = searchApi;
