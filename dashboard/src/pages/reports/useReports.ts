/**
 * The reports' state and calls: which tabs a staff member sees, the period / course filters, and each tab's own
 * filters and request. Shared by the current and the redesigned reports screens; moved here unchanged from
 * ReportsPage.tsx and the tab files.
 */
import { useState } from "react";
import { AlertTriangle, BarChart3, BookOpen, ClipboardCheck, ShieldAlert } from "lucide-react";
import { usePage } from "@/lib/pagination";
import { useFeature, useModuleOn } from "@/lib/features";
import { usePermissions } from "@/lib/permissions";
import {
  useGetAtRiskReportQuery, useGetCourseLecturesReportQuery, useGetCoursesReportQuery, useGetExamsReportQuery,
  useGetIntegrityReportQuery, type LectureFunnelRow, type RiskReason,
} from "@/services/analyticsApi";
import { useGetCoursesQuery } from "@/services/coursesApi";

const STUDENT_VIEW = ["students.view_generalsecondarystudent", "students.view_igstudent", "students.view_adultlearner"];
export type Tab = "overview" | "atRisk" | "courses" | "exams" | "integrity";
export interface Filters { days: number; course?: number }
export const PERIODS = [7, 30, 90, 365];

/** The page: the tabs this staff member may open, the period and course filters, and which filters a tab uses. */
export function useReportsFilters() {
  const { canAny } = usePermissions();
  // The exams report is wholly exams data, the integrity report wholly student_tracking data: no tab while that
  // module is off (its API answers 404).
  const exams = useFeature("exams");
  const tracking = useModuleOn("student_tracking");   // the key and its behavior_tracking flag (§2.3)
  const tabs = ([
    { key: "overview", icon: BarChart3, show: true },
    { key: "atRisk", icon: AlertTriangle, show: canAny(...STUDENT_VIEW, "courses.view_assessmentattempt") },
    { key: "courses", icon: BookOpen, show: canAny("courses.view_course") },
    { key: "exams", icon: ClipboardCheck, show: exams && canAny("courses.view_assessmentattempt") },
    { key: "integrity", icon: ShieldAlert, show: tracking && canAny("tracking.view_behaviorevent") },
  ] as const).filter((x) => x.show);
  const [tab, pickTab] = useState<Tab>("overview");
  // Each tab's table keeps its page in ?page=: another tab opens on its first page.
  const [, setPage] = usePage();
  const setTab = (next: Tab) => { pickTab(next); setPage(1, true); };
  const [days, setDays] = useState(30);
  const [course, setCourse] = useState<number | undefined>(undefined);
  const { data: courses = [] } = useGetCoursesQuery(undefined, { skip: !canAny("courses.view_course") });
  const filters: Filters = { days, course };
  const usesCourse = tab === "overview" || tab === "exams" || tab === "atRisk";
  const usesDays = tab !== "atRisk";
  return { tabs, tab, setTab, days, setDays, course, setCourse, courses, filters, usesCourse, usesDays };
}

/** At-risk students: the reason filter, the search and the page. */
export function useAtRiskReport(course?: number) {
  const [reason, setReason] = useState<RiskReason | "">("");
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(`${reason}|${search}|${course}`);
  const { data, isLoading, isError, isFetching } = useGetAtRiskReportQuery({
    page, reason: reason || undefined, search: search.trim() || undefined, course,
  });
  return { reason, setReason, search, setSearch, page, setPage, data, isLoading, isError, isFetching };
}

/** Courses: the report and the course whose lecture drop-off is shown (the first one until one is picked).
 *  `paged` (v2): the table pages on the server, the page in the URL. */
export function useCoursesReport(days: number, paged = false) {
  const [page, setPage] = usePage(days);
  const { data, isLoading, isError, isFetching } = useGetCoursesReportQuery(paged ? { days, page } : { days });
  const [selected, setSelected] = useState<number | null>(null);
  const current = selected ?? data?.results[0]?.course_id ?? null;
  return { data, isLoading, isError, isFetching, current, setSelected, page, setPage };
}

/** One course's lecture drop-off. */
export function useLectureFunnel(course: number, days: number) {
  return useGetCourseLecturesReportQuery({ course, days });
}

/** The biggest single drop between consecutive lectures: where students quit. */
export function biggestDrop(rows: Pick<LectureFunnelRow, "position" | "students">[]) {
  let drop: { from: number; to: number; diff: number } | null = null;
  for (let i = 1; i < rows.length; i++) {
    const diff = rows[i - 1].students - rows[i].students;
    if (diff > 0 && (!drop || diff > drop.diff)) drop = { from: rows[i - 1].position, to: rows[i].position, diff };
  }
  return drop;
}

/** Exams: the report, narrowed to one assessment once picked. `paged` (v2): the table pages on the server. */
export function useExamsReport(filters: Filters, paged = false) {
  const [assessment, setAssessment] = useState<number | undefined>(undefined);
  const [page, setPage] = usePage(`${filters.days}|${filters.course}`);
  const { data, isLoading, isError, isFetching } = useGetExamsReportQuery(
    paged ? { ...filters, assessment, page } : { ...filters, assessment });
  return { assessment, setAssessment, data, isLoading, isError, isFetching, page, setPage };
}

/** Integrity: the search and the page of students with the most violations. */
export function useIntegrityReport(days: number) {
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(`${days}|${search}`);
  const { data, isLoading, isError } = useGetIntegrityReportQuery({ days, page, search: search.trim() || undefined });
  return { search, setSearch, page, setPage, data, isLoading, isError };
}
