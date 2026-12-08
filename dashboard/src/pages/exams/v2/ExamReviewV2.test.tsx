import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextPage, pageOf } from "@/test/pager";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import { ExamReviewStudentsPage } from "../ExamReviewStudentsPage";
import { StudentExamReviewPage } from "../StudentExamReviewPage";

/* The redesigned grading list and grading screen (staff_ui_v2): the same three requests with the same arguments as
   the current screens, the same area checks, and the same grade payload. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  students: [] as unknown[],
  total: undefined as number | undefined,
  studentArgs: [] as unknown[],
  attemptsArgs: [] as unknown[],
  attempts: [] as unknown[],
  attempt: undefined as unknown,
  grades: [] as unknown[],
}));
vi.mock("@/services/academicApi", async (orig) => ({
  ...(await orig()),
  useGetReviewStudentsQuery: (args: unknown) => {
    h.studentArgs.push(args);
    return { data: { count: h.total ?? h.students.length, next: null, previous: null, page: (args as { page: number }).page, results: h.students }, isLoading: false, isFetching: false, isError: false };
  },
  useGetStudentAttemptsQuery: (args: unknown) => {
    h.attemptsArgs.push(args);
    return { data: { count: h.total ?? h.attempts.length, next: null, previous: null, page: (args as { page: number }).page, results: h.attempts }, isLoading: false };
  },
  useGetAttemptQuery: (id: number, opts: { skip?: boolean }) => ({
    data: opts?.skip ? undefined : h.attempt, isFetching: false, isError: false, error: undefined, id,
  }),
  useGradeAttemptMutation: () => [(arg: unknown) => {
    h.grades.push(arg);
    return { unwrap: async () => h.attempt };
  }, { isLoading: false }],
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="v1-topbar">{title}</h1> }));

const ME = (permissions: string[]): StaffMe => ({ id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });
const BOTH = ME(["courses.view_assessmentattempt", "courses.view_assessment"]);
const GRADER = ME(["courses.view_assessmentattempt"]);

const student = (id: number, pending: number) => ({
  user_id: id, name: `Fixture Student ${id}`, phone: `0100000000${id}`, track: "SCHOOL", grade: "3", attempts_count: 2,
  pending_count: pending, last_submitted_at: "2026-01-02T10:00:00Z", avg_pct: 72.4,
});
const summary = (id: number, status: "PENDING" | "REVIEWED" | "AUTO") => ({
  id, user: 51, assessment: 9, assessment_title: `Fixture exam ${id}`, assessment_type: "EXAM", course: 3, course_title: "Fixture Course A",
  score: 1, total_scoreable: 2, score_pct: 50, marks_awarded: "1", gradable_marks: "2", total_marks: "4", final_marks: null, final_pct: null,
  grade_pct: 50, review_status: status, pending_count: status === "PENDING" ? 1 : 0, duration_seconds: 1500,
  submitted_at: "2026-01-02T10:00:00Z", reviewed_at: null, reviewed_by_name: null,
});
const record = (id: number, extra: Record<string, unknown>) => ({
  id, text: `Fixture answer question ${id}`, type: "MCQ", marks: "2", marks_awarded: "2", auto_marks_awarded: "2", teacher_marks: null,
  selected_ids: [1], correct_ids: [1], text_answer: "", is_correct: true, choices: [{ id: 1, text: "Fixture A" }, { id: 2, text: "Fixture B" }],
  feedback: "", needs_review: false, outcome: "correct", ...extra,
});
const ATTEMPT = {
  ...summary(71, "PENDING"),
  student: { user_id: 51, name: "Fixture Student 51", track: "SCHOOL", phone: "01000000001" },
  teacher_feedback: "",
  summary: { marks_awarded: "2", total_marks: "4", pending_count: 1, pct: 50 },
  can_grade: true,
  records: [
    record(1, {}),
    record(2, { type: "SHORT_ANSWER", choices: [], selected_ids: [], correct_ids: [], text_answer: "Fixture typed answer", marks_awarded: "0",
      auto_marks_awarded: null, is_correct: null, needs_review: true, outcome: "pending" }),
  ],
};

afterEach(() => {
  cleanup();
  Object.assign(h, { me: undefined, total: undefined, students: [], studentArgs: [], attemptsArgs: [], attempts: [], attempt: undefined, grades: [] });
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderAt(path: string, version: UiVersion = "v2", me: StaffMe = BOTH) {
  h.me = me;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/exams/review" element={<ExamReviewStudentsPage />} />
          <Route path="/exams/review/:userId" element={<StudentExamReviewPage />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

describe("grading list (/exams/review)", () => {
  it("the switch: the current list when staff_ui_v2 is off, the kit table for v2", () => {
    h.students = [student(1, 1)];
    renderAt("/exams/review", "v1");
    expect(screen.getByTestId("v1-topbar")).toBeInTheDocument();
    expect(document.querySelector('[data-screen="exam-review-v2"]')).toBeNull();
    cleanup();
    renderAt("/exams/review", "v2");
    expect(screen.queryByTestId("v1-topbar")).toBeNull();
    expect(document.querySelector('[data-screen="exam-review-v2"]')).not.toBeNull();
  });

  it("the same request: status, search and page", () => {
    h.students = [student(1, 1), student(2, 0)];
    renderAt("/exams/review");
    expect(h.studentArgs.at(-1)).toEqual({ page: 1, status: "pending", search: undefined });
    fireEvent.click(screen.getByRole("button", { name: "All students" }));
    expect(h.studentArgs.at(-1)).toEqual({ page: 1, status: "all", search: undefined });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search by name or phone" }), { target: { value: " fixture " } });
    expect(h.studentArgs.at(-1)).toEqual({ page: 1, status: "all", search: "fixture" });
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("1 to grade");
    expect(rows[2]).toHaveTextContent("All graded");
  });

  it("a row opens the student's submissions", () => {
    h.students = [student(7, 1)];
    renderAt("/exams/review");
    fireEvent.click(screen.getByText("3 · 01000000007"));
    expect(screen.getByTestId("where")).toHaveTextContent("/exams/review/7");
  });

  it("the empty state offers every student", () => {
    renderAt("/exams/review");
    expect(screen.getByText(/Nothing waiting for grading/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all students" }));
    expect(h.studentArgs.at(-1)).toMatchObject({ status: "all" });
  });

  it("the section tabs appear only with both areas, as today", () => {
    renderAt("/exams/review", "v2", BOTH);
    const nav = screen.getByRole("navigation", { name: "Exams sections" });
    expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/exams/review", "/exams/manage"]);
    cleanup();
    renderAt("/exams/review", "v2", GRADER);
    expect(screen.queryByRole("navigation", { name: "Exams sections" })).toBeNull();
  });
});

describe("grading screen (/exams/review/:userId)", () => {
  it("selects the first attempt waiting for a grade, with the same attempts request", async () => {
    h.attempts = [summary(70, "REVIEWED"), summary(71, "PENDING")];
    renderAt("/exams/review/51");
    expect(h.attemptsArgs.at(-1)).toEqual({ user: 51, page: 1, status: undefined });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/exams/review/51?attempt=71"));
    fireEvent.change(screen.getByRole("combobox", { name: "Filter" }), { target: { value: "PENDING" } });
    expect(h.attemptsArgs.at(-1)).toEqual({ user: 51, page: 1, status: "PENDING" });
  });

  it("shows the attempt, its duration, and keeps finalising blocked until every pending answer has a mark", () => {
    h.attempts = [summary(71, "PENDING")];
    h.attempt = ATTEMPT;
    renderAt("/exams/review/51?attempt=71");
    const grader = document.querySelector("[data-grader]") as HTMLElement;
    expect(grader).toHaveTextContent("25 min");
    expect(within(grader).getByText("Fixture typed answer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save & finalize grade" })).toBeDisabled();
    fireEvent.change(screen.getAllByRole("spinbutton")[1], { target: { value: "3" } });
    expect(screen.getByText("Enter a mark between 0 and 2.")).toBeInTheDocument();
    expect(screen.getAllByRole("spinbutton")[1]).toHaveAttribute("aria-invalid", "true");
  });

  it.each(["v1", "v2"] as const)("%s marks a submission the server flagged late (list and grader), and only that one", (version) => {
    h.attempts = [{ ...summary(71, "PENDING"), submitted_late: true }, { ...summary(70, "REVIEWED"), submitted_late: false }];
    h.attempt = { ...ATTEMPT, submitted_late: true };
    renderAt("/exams/review/51?attempt=71", version);
    const late = screen.getAllByTitle("Submitted after the time limit");
    expect(late).toHaveLength(2); // the late row + the grader header; the on-time row has none
    for (const el of late) expect(el).toHaveTextContent("Late");
  });

  it("read-only when the server says the role cannot grade", () => {
    h.attempt = { ...ATTEMPT, can_grade: false };
    renderAt("/exams/review/51?attempt=71");
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    for (const box of screen.getAllByRole("spinbutton")) expect(box).toBeDisabled();
    expect(screen.getByText(/your role can't grade them/)).toBeInTheDocument();
  });

  it("the profile link stays behind the studentProfile area", () => {
    h.attempt = ATTEMPT;
    renderAt("/exams/review/51?attempt=71", "v2", ME([]));
    expect(screen.queryByRole("link", { name: /Student profile/ })).toBeNull();
    cleanup();
    renderAt("/exams/review/51?attempt=71", "v2", GRADER);
    expect(screen.getByRole("link", { name: /Student profile/ })).toHaveAttribute("href", "/students/51/profile");
  });

  it("sends exactly the current screen's grade payload, draft and final", async () => {
    const grade = async (version: UiVersion, finalize: boolean) => {
      h.attempt = ATTEMPT;
      h.grades = [];
      renderAt("/exams/review/51?attempt=71", version);
      const [, pending] = screen.getAllByRole("spinbutton");
      fireEvent.change(pending, { target: { value: "1.5" } });
      const [, , comment] = screen.getAllByRole("textbox");
      fireEvent.change(comment, { target: { value: "Fixture comment" } });
      fireEvent.change(screen.getAllByRole("textbox").at(-1)!, { target: { value: "Fixture overall" } });
      fireEvent.click(screen.getByRole("button", { name: finalize ? "Save & finalize grade" : "Save draft" }));
      await waitFor(() => expect(h.grades).toHaveLength(1));
      const out = h.grades;
      cleanup();
      return out;
    };
    for (const finalize of [false, true]) {
      const v1 = await grade("v1", finalize);
      const v2 = await grade("v2", finalize);
      expect(v1[0]).toMatchObject({ id: 71, finalize, feedback: "Fixture overall" });
      expect(v2).toEqual(v1);
    }
  });
});

describe("exam review v2: server pagination (demo feedback G)", () => {
  const where = () => new URL(screen.getByTestId("where").textContent ?? "", "http://x").searchParams;

  it("students: page 2 in the URL; another status or a search goes back to page 1", () => {
    h.students = [student(1, 1)];
    h.total = 45;
    renderAt("/exams/review");
    nextPage();
    expect(h.studentArgs.at(-1)).toEqual({ page: 2, status: "pending", search: undefined });
    expect(where().get("page")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "All students" }));
    expect(h.studentArgs.at(-1)).toEqual({ page: 1, status: "all", search: undefined });
    nextPage();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search by name or phone" }), { target: { value: "fix" } });
    expect(pageOf(h.studentArgs.at(-1))).toBe(1);
    expect(where().get("page")).toBeNull();
  });

  it("one student's attempts: page 2 in the URL survives picking an attempt; a filter goes back to page 1", async () => {
    h.attempts = [summary(70, "REVIEWED"), summary(71, "PENDING")];
    h.total = 45;
    renderAt("/exams/review/51?page=2");
    expect(h.attemptsArgs.at(-1)).toEqual({ user: 51, page: 2, status: undefined });
    await waitFor(() => expect(where().get("attempt")).toBe("71"));
    expect(where().get("page")).toBe("2");   // selecting an attempt keeps the list's page
    fireEvent.change(screen.getByRole("combobox", { name: "Filter" }), { target: { value: "PENDING" } });
    expect(h.attemptsArgs.at(-1)).toEqual({ user: 51, page: 1, status: "PENDING" });
  });
});
