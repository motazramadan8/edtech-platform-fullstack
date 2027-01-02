import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";

/* The redesigned reports (staff_ui_v2): the same tabs for the same permissions, the same filters and report calls,
   links only behind the same area checks, and only what each endpoint returns. Made-up fixture data only. */
const { h, call, NOW, DAILY } = vi.hoisted(() => {
  const h = { me: undefined as unknown, calls: {} as Record<string, unknown[]>, features: ["exams", "student_tracking"] as string[],
    atRisk: undefined as unknown, flags: {} as Record<string, boolean>, total: {} as Record<string, number>,
    answer: {} as Record<string, unknown> };
  const call = (name: string, fixture: unknown) => (arg: unknown) => {
    (h.calls[name] ??= []).push(arg);
    const data = h.answer[name] ?? fixture;   // h.answer[name] replaces the fixture for one test
    // h.total[name]: the table has that many rows on the server (the page asked for comes back)
    const total = h.total[name];
    const paged = total === undefined ? data : { ...(data as object), count: total, page: (arg as { page?: number }).page ?? 1 };
    return { data: paged, isLoading: false, isError: false, isFetching: false };
  };
  const NOW = "2026-01-15T09:00:00Z";
  const DAILY = [{ date: "2026-01-14", active_students: 4, lectures_started: 2 }, { date: "2026-01-15", active_students: 6, lectures_started: 3 }];
  return { h, call, NOW, DAILY };
});
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: h.flags } }) }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/coursesApi", async (orig) => ({
  ...(await orig()),
  useGetCoursesQuery: (arg: unknown, opts: unknown) => {
    (h.calls.courses ??= []).push([arg, opts]);
    return { data: [{ id: 3, title: "Fixture course" }] };
  },
}));
vi.mock("@/services/analyticsApi", async (orig) => ({
  ...(await orig()),
  useGetOverviewReportQuery: call("overview", {
    days: 30, course: null, series: DAILY, heatmap: null,
    kpis: { active_students: { value: 41, previous: 30, change_pct: 36.7 }, violations: { value: 2, previous: 1, change_pct: 100 } },
  }),
  // h.atRisk replaces the answer for one test
  useGetAtRiskReportQuery: ((data: unknown) => (arg: unknown) => call("atRisk", h.atRisk ?? data)(arg))({
    count: 1, next: null, previous: null, page: 1,
    summary: { inactive: 1, low_grade: 0, low_completion: 0, violations: 0 },
    thresholds: { inactive_days: 7, low_grade: 50, low_completion: 30, completion_grace_days: 14, violations: 3 },
    results: [{ user_id: 21, name: "Fixture Student", phone: "01000000021", reasons: ["inactive"], last_active: NOW, days_inactive: 9,
      avg_grade: 45, exams: 2, completion_pct: 20, courses: 1, violations: 0, download_attempts: 0 }],
  }),
  useGetCoursesReportQuery: call("courses", { days: 30, results: [
    { course_id: 3, title: "Fixture course", is_active: true, lectures: 4, enrolled: 10, active_learners: 6, avg_completion: 55, finished: 2,
      lectures_started: 30, watch_hours: 12, exam_submissions: 8, avg_grade: 71 },
    { course_id: 4, title: "Fixture course two", is_active: false, lectures: 2, enrolled: 3, active_learners: 1, avg_completion: null, finished: 0,
      lectures_started: 2, watch_hours: 1, exam_submissions: 0, avg_grade: null },
  ] }),
  useGetCourseLecturesReportQuery: call("lectures", { course_id: 3, title: "Fixture course", enrolled: 10, results: [
    { position: 1, lecture_id: 1, title: "Fixture lecture 1", module: null, students: 9, reach_pct: 90, opens: 12, opened_in_period: 9, completed_video: 7, avg_watch_minutes: 14 },
    { position: 2, lecture_id: 2, title: "Fixture lecture 2", module: null, students: 4, reach_pct: 40, opens: 5, opened_in_period: 4, completed_video: 3, avg_watch_minutes: 9 },
  ] }),
  useGetExamsReportQuery: call("exams", {
    days: 30, assessment: null, pass_mark: 50, totals: { attempts: 8, students: 6, avg_grade: 64, pending: 2 },
    results: [{ assessment_id: 9, title: "Fixture exam", type: "EXAM", attempts: 8, students: 6, avg_grade: 64, pass_rate: 75, avg_minutes: 21, pending: 2 }],
    distribution: [{ range: "50–59", from: 50, count: 3 }], hardest_questions: [],
  }),
  useGetIntegrityReportQuery: call("integrity", {
    count: 1, next: null, previous: null, page: 1, days: 30, types: ["copy_text", "devtools_open"], by_type: { copy_text: 3, devtools_open: 1 },
    daily: [{ date: "2026-01-15", copy_text: 3, devtools_open: 1 }],
    results: [{ user_id: 22, name: "Fixture Offender", phone: null, total: 4, by_type: { copy_text: 3, devtools_open: 1 }, last_at: NOW }],
  }),
}));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
// recharts needs a laid-out box; the charts are not what these tests check
vi.mock("recharts", async (orig) => ({ ...(await orig()), ResponsiveContainer: () => <div data-testid="chart" /> }));

import { ReportsPage } from "../ReportsPage";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";

const ALL = ["students.view_generalsecondarystudent", "courses.view_assessmentattempt", "courses.view_course", "tracking.view_behaviorevent"];
const me = (permissions: string[]): StaffMe => ({ id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

afterEach(() => { cleanup(); h.calls = {}; h.features = ["exams", "student_tracking"]; h.atRisk = undefined; h.flags = {}; h.total = {}; h.answer = {}; });

function renderReports({ version = "v2", permissions = ALL }: { version?: UiVersion; permissions?: string[] } = {}) {
  h.me = me(permissions);
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter><ReportsPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}
const tab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));
const report = (name: string) => document.querySelector(`[data-report="${name}"]`) as HTMLElement;

describe("reports: the staff_ui_v2 switch", () => {
  it("v1 draws the current page, v2 the redesigned one, with the same overview and course-list calls", () => {
    const v1 = renderReports({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    const first = { ...h.calls };
    cleanup(); h.calls = {};
    const v2 = renderReports();
    expect(v2.container.querySelector(".staff-v2 [data-screen='reports-v2']")).not.toBeNull();
    expect(h.calls.overview[0]).toEqual(first.overview[0]);
    expect(h.calls.courses[0]).toEqual(first.courses[0]);
    expect(h.calls.overview[0]).toEqual({ days: 30, course: undefined });
  });

  it("loading: neither screen and no report call", () => {
    const { container } = renderReports({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(h.calls.overview).toBeUndefined();
  });
});

describe("reports v2", () => {
  it("the exams tab follows the exams module (its report is wholly exam data), in v1 and v2", () => {
    for (const version of ["v1", "v2"] as const) {
      h.features = ["student_tracking"];
      renderReports({ version });
      expect(screen.queryByRole("tab", { name: /exams/i })).toBeNull();
      expect(screen.getAllByRole("tab")).toHaveLength(4);
      cleanup();
      h.features = ["exams", "student_tracking"];
      renderReports({ version });
      expect(screen.getByRole("tab", { name: /exams/i })).toBeInTheDocument();
      cleanup();
    }
    expect(h.calls.exams).toBeUndefined();
  });

  it("exams OFF: the at-risk grade column and the courses exam columns are gone (no empty placeholders), in v1 and v2", () => {
    for (const version of ["v1", "v2"] as const) {
      for (const on of [false, true]) {
        h.features = on ? ["exams"] : [];
        renderReports({ version });
        tab(/at risk/i);
        expect(within(report("atRisk") ?? document.body).queryAllByText("Avg grade")).toHaveLength(on ? 1 : 0);
        cleanup();
        renderReports({ version });
        tab(/^courses$/i);
        expect(screen.queryAllByRole("columnheader", { name: "Avg grade" })).toHaveLength(on ? 1 : 0);
        expect(screen.queryAllByRole("columnheader", { name: "Exams" })).toHaveLength(on ? 1 : 0);
        cleanup();
      }
    }
  });

  it("student_tracking OFF (key, or its behavior_tracking flag): no violations, watch-hour or video columns, in v1 and v2", () => {
    for (const version of ["v1", "v2"] as const) {
      const counts: Record<string, number[]> = {};
      for (const state of ["on", "keyOff", "flagOff"] as const) {
        h.features = state === "keyOff" ? ["exams"] : ["exams", "student_tracking"];
        h.flags = state === "flagOff" ? { behavior_tracking: false } : {};
        renderReports({ version });
        tab(/at risk/i);
        (counts.violations ??= []).push(screen.queryAllByText("Violations").length);
        cleanup();
        renderReports({ version });
        tab(/^courses$/i);
        for (const name of ["Watch hours", "Watched to the end", "Avg watch / student"]) {
          (counts[name] ??= []).push(screen.queryAllByRole("columnheader", { name }).length);
        }
        cleanup();
      }
      expect(counts.violations[1]).toBe(counts.violations[0] - 1);   // the column header (the card follows the data)
      expect(counts.violations[2]).toBe(counts.violations[0] - 1);
      for (const name of ["Watch hours", "Watched to the end", "Avg watch / student"]) expect(counts[name]).toEqual([1, 0, 0]);
    }
    h.flags = {};
  });

  it("shows a tab only for the same permissions", () => {
    renderReports();
    expect(screen.getAllByRole("tab").map((x) => x.textContent)).toHaveLength(5);
    cleanup();
    renderReports({ permissions: ["courses.view_course"] });
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(h.calls.courses.at(-1)).toEqual([undefined, { skip: false }]);
    cleanup();
    renderReports({ permissions: ["tracking.view_behaviorevent"] });
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(h.calls.courses.at(-1)).toEqual([undefined, { skip: true }]);
  });

  it("the integrity tab follows the student_tracking module (its report is wholly behaviour data), in v1 and v2", () => {
    for (const version of ["v1", "v2"] as const) {
      h.features = ["exams"];
      renderReports({ version });
      expect(screen.queryByRole("tab", { name: /integrity/i })).toBeNull();
      expect(screen.getAllByRole("tab")).toHaveLength(4);
      cleanup();
      h.features = ["exams", "student_tracking"];
      renderReports({ version });
      expect(screen.getByRole("tab", { name: /integrity/i })).toBeInTheDocument();
      cleanup();
      // §2.3: the key ON with its behavior_tracking sub-switch flag OFF counts as OFF
      h.flags = { behavior_tracking: false };
      renderReports({ version });
      expect(screen.queryByRole("tab", { name: /integrity/i })).toBeNull();
      cleanup();
      h.flags = {};
    }
    expect(h.calls.integrity).toBeUndefined();
  });

  it("at risk: a reason the server leaves out (violations while student_tracking is off) has no card", () => {
    renderReports();
    tab(/at risk/i);
    expect(within(report("atRisk")).getAllByRole("button", { pressed: false })).toHaveLength(4);
    cleanup();
    h.atRisk = {
      count: 1, next: null, previous: null, page: 1,
      summary: { inactive: 1, low_grade: 0, low_completion: 0 },
      thresholds: { inactive_days: 7, low_grade: 50, low_completion: 30, completion_grace_days: 14 },
      results: [{ user_id: 21, name: "Fixture Student", phone: null, reasons: ["inactive"], last_active: null, days_inactive: null,
        avg_grade: null, exams: 0, completion_pct: null, courses: 1 }],
    };
    for (const version of ["v1", "v2"] as const) {
      renderReports({ version });
      tab(/at risk/i);
      expect(document.querySelectorAll("button[aria-pressed]")).toHaveLength(3);   // inactive, low grade, low completion
      expect(screen.getByText("Fixture Student")).toBeInTheDocument();
      cleanup();
    }
  });

  it("the period and course filters drive the same overview call", () => {
    renderReports();
    fireEvent.click(screen.getByRole("button", { name: /^7/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "3" } });
    expect(h.calls.overview.at(-1)).toEqual({ days: 7, course: 3 });
    expect(report("overview")).toHaveTextContent("41");
  });

  it("at risk: no period filter; reason and search drive the same call; profile links follow the area", () => {
    renderReports();
    tab(/at risk/i);
    expect(screen.queryByRole("group")).toBeNull();
    expect(h.calls.atRisk.at(-1)).toEqual({ page: 1, reason: undefined, search: undefined, course: undefined });
    fireEvent.click(within(report("atRisk")).getAllByRole("button", { pressed: false })[0]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " fix " } });
    expect(h.calls.atRisk.at(-1)).toEqual({ page: 1, reason: "inactive", search: "fix", course: undefined });
    expect(screen.getByRole("link", { name: "Fixture Student" })).toHaveAttribute("href", "/students/21/profile");
  });

  it("integrity without the student-profile area (tracking only): names without links", () => {
    renderReports({ permissions: ["tracking.view_behaviorevent"] });
    tab(/integrity/i);
    expect(screen.getByText("Fixture Offender")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Fixture Offender" })).toBeNull();
  });

  it.each(["v2", "v1"] as const)("integrity (%s): a deleted account keeps its figures, without a name or a link", (version) => {
    h.answer.integrity = { count: 1, page: 1, days: 30, types: ["copy_text"], by_type: { copy_text: 3 }, daily: [],
      results: [{ user_id: 23, user_erased: true, name: "حساب محذوف", phone: "erased-1234567890", total: 3, by_type: { copy_text: 3 }, last_at: NOW }] };
    renderReports({ version });
    tab(/integrity/i);
    expect(screen.getByText("Deleted account")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /deleted account|محذوف/i })).toBeNull();
  });

  it("courses: the lecture drop-off of the first course, then of the picked one", () => {
    renderReports();
    tab(/courses/i);
    expect(h.calls.courses.at(-1)).toEqual({ days: 30 });   // every course: the charts cover them all
    expect(h.calls.lectures.at(-1)).toEqual({ course: 3, days: 30 });
    expect(report("courses")).toHaveTextContent(/5/);
    fireEvent.click(screen.getByRole("button", { name: /Fixture course two/ }));
    expect(h.calls.lectures.at(-1)).toEqual({ course: 4, days: 30 });
  });

  it("exams: picking an exam narrows the same call; the pending link only with the exam-review area", () => {
    renderReports();
    tab(/exams/i);
    expect(h.calls.exams.at(-1)).toEqual({ days: 30, course: undefined, assessment: undefined, page: 1 });
    expect(screen.getByRole("link", { name: "2" })).toHaveAttribute("href", "/exams/review");
    fireEvent.click(screen.getByRole("button", { name: "Fixture exam" }));
    expect(h.calls.exams.at(-1)).toEqual({ days: 30, course: undefined, assessment: 9, page: 1 });
  });

  it("integrity: the search drives the same call", () => {
    renderReports();
    tab(/integrity/i);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "off" } });
    expect(h.calls.integrity.at(-1)).toEqual({ days: 30, page: 1, search: "off" });
  });
});

describe("reports v2: server pagination (demo feedback G)", () => {
  it("at risk: the pager asks for page 2 (kept in the URL); a reason or a search goes back to page 1", () => {
    h.total = { atRisk: 45 };
    renderReports();
    tab(/at risk/i);
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(pageOf(h.calls.atRisk.at(-1))).toBe(2);
    expect(currentSearch().get("risk_page")).toBe("2");
    fireEvent.click(within(report("atRisk")).getAllByRole("button", { pressed: false })[0]);
    expect(pageOf(h.calls.atRisk.at(-1))).toBe(1);
    nextPage();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fix" } });
    expect(pageOf(h.calls.atRisk.at(-1))).toBe(1);
  });

  it("integrity: page 2, then a search or another period goes back to page 1", () => {
    h.total = { integrity: 45 };
    renderReports();
    tab(/integrity/i);
    nextPage();
    expect(h.calls.integrity.at(-1)).toEqual({ days: 30, page: 2, search: undefined });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "off" } });
    expect(h.calls.integrity.at(-1)).toEqual({ days: 30, page: 1, search: "off" });
    nextPage();
    fireEvent.click(screen.getByRole("button", { name: /^7/ }));
    expect(h.calls.integrity.at(-1)).toEqual({ days: 7, page: 1, search: "off" });
  });

  it("courses: on table page 2 the charts and the drop-off still cover every course; another period goes back to page 1", () => {
    // 45 courses, as the server sorts them: most active learners first
    const rows = Array.from({ length: 45 }, (_, i) => ({
      course_id: 100 + i, title: `Fixture course ${100 + i}`, is_active: true, lectures: 4, enrolled: 90 - i, active_learners: 60 - i,
      avg_completion: 50, finished: 1, lectures_started: 3, watch_hours: 1, exam_submissions: 1, avg_grade: 70,
    }));
    h.answer = { courses: { days: 30, results: rows } };
    renderReports();
    tab(/courses/i);
    const table = () => screen.getByRole("table", { name: "Course engagement" });
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(currentSearch().get("courses_page")).toBe("2");
    expect(within(table()).getByText("Fixture course 120")).toBeInTheDocument();   // rows 21-40
    expect(within(table()).queryByText("Fixture course 100")).toBeNull();
    // the charts: every course, the top one by active learners included, scaled on the whole list
    const meters = within(report("courses")).getAllByRole("meter", { name: "Fixture course 100" });
    expect(meters).toHaveLength(2);
    expect(within(report("courses")).getAllByRole("meter", { name: "Fixture course 144" })).toHaveLength(2);
    expect(meters[1]).toHaveAttribute("aria-valuemax", "90");
    expect(h.calls.lectures.at(-1)).toEqual({ course: 100, days: 30 });   // the top course, not page 2's first
    expect(h.calls.courses.every((a) => !(a as { page?: number }).page)).toBe(true);   // one request, unpaged
    fireEvent.click(screen.getByRole("button", { name: /^7/ }));
    expect(currentSearch().get("courses_page")).toBeNull();
    expect(pager()).toHaveTextContent("Page 1 of 3");
  });

  it("exams: the results table pages (totals and charts stay whole); another course goes back to page 1", () => {
    h.total = { exams: 45 };
    renderReports();
    tab(/exams/i);
    nextPage();
    expect(h.calls.exams.at(-1)).toEqual({ days: 30, course: undefined, assessment: undefined, page: 2 });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "3" } });
    expect(h.calls.exams.at(-1)).toEqual({ days: 30, course: 3, assessment: undefined, page: 1 });
  });

  it("another report tab opens on its own first page, with no request for the other tab's page", () => {
    h.total = { atRisk: 45, integrity: 45 };
    renderReports();
    tab(/at risk/i);
    nextPage();
    expect(currentSearch().get("risk_page")).toBe("2");
    tab(/integrity/i);
    expect(h.calls.integrity.map(pageOf)).toEqual([1]);   // its only request: page 1
    tab(/at risk/i);
    expect(pageOf(h.calls.atRisk.at(-1))).toBe(2);   // back on at risk: its page is still in the URL
  });
});
