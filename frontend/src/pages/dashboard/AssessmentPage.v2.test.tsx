import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The redesigned exam screens (ui_v2) keep every rule of the current ones (AssessmentPage.test.tsx): nothing starts
   before the config, one submit, the time-up auto submit, verdicts only from the server's review after submission.
   The watermark is the real component: on these screens it is rendered into document.body. */

const submitCalls: unknown[] = [];
const startCalls: unknown[] = [];
let releaseSubmit: () => void = () => {};
let timeLimit: number | null = null;

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: "3rdParty", init: () => {} } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div id="layout">{children}</div> }));
vi.mock("@/lib/watermark", () => ({ watermarkText: () => "Fixture Student · 01000000001" }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: { id: 1, phone_number: "01000000001" } }) }));
vi.mock("@/services/coursesApi", () => ({
  useGetCourseQuery: () => ({ data: { id: 3, title: "Course" } }),
  useGetAssessmentDirectQuery: () => ({
    isLoading: false,
    isError: false,
    data: {
      id: 10, title: "Quiz", description: "", assessment_type: "QUIZ", time_limit: timeLimit, reveal_answers: "AFTER_SUBMIT",
      questions: [{ id: 1, question_type: "MCQ", text: "Q1", image: null, order: 1, max_selections: null, marks: "1.00",
        expected_time_seconds: null, choices: [{ id: 11, text: "A", order: 1 }, { id: 12, text: "B", order: 2 }] }],
    },
  }),
  useStartAssessmentMutation: () => [(args: unknown) => { startCalls.push(args); return Promise.resolve({}); }],
  useSubmitAssessmentMutation: () => [
    (args: unknown) => {
      submitCalls.push(args);
      return {
        unwrap: () => new Promise((resolve) => {
          releaseSubmit = () => resolve({ id: 1, score: 1, total_scoreable: 1, score_pct: 100, marks_awarded: "1.00",
            gradable_marks: "1.00", total_marks: "1.00", submitted_at: "",
            review: [{ question_id: 1, is_correct: true, marks: "1.00", marks_awarded: "1.00", selected_ids: [11], correct_choice_ids: [11] }] });
        }),
      };
    },
  ],
}));

const { default: AssessmentPage } = await import("./AssessmentPage");
const { UiVersionContext } = await import("@/lib/uiVersion");

function quiz(version: "loading" | "v2" = "v2") {
  return (
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={["/courses/3/assessments/10"]}>
        <Routes><Route path="/courses/:courseId/assessments/:assessmentId" element={<AssessmentPage />} /></Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>
  );
}
const start = () => fireEvent.click(screen.getByRole("button", { name: "quiz.start" }));
const answer = () => fireEvent.click(screen.getByRole("button", { name: /^A$/ }));
const submitButton = () => screen.getAllByRole("button", { name: /quiz\.submit/ })[0];
const watermarks = () => [...document.body.querySelectorAll<HTMLElement>('div[aria-hidden][dir="ltr"]')].filter((el) => el.querySelector(".grid-cols-3"));

beforeEach(() => { submitCalls.length = 0; startCalls.length = 0; timeLimit = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("ui_v2 exam: the watermark", () => {
  it("is one layer, a child of body (not of the page), fixed, 36 tiles, on start, in the exam and after it", async () => {
    render(quiz());
    const check = () => {
      const all = watermarks();
      expect(all).toHaveLength(1);
      expect(all[0].parentElement).toBe(document.body);
      expect(document.getElementById("layout")!.contains(all[0])).toBe(false);
      expect(all[0].className).toContain("fixed inset-0 z-[9000]");
      expect(all[0].querySelectorAll(".grid-cols-3 > span")).toHaveLength(36);
      expect(all[0].textContent).toContain("Fixture Student · 01000000001");
    };
    check();
    start(); answer(); check();
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    check();
  });
});

describe("ui_v2 exam: the same rules", () => {
  it("while the config loads, start does nothing and no timer runs (the current screen shows meanwhile)", () => {
    vi.useFakeTimers();
    timeLimit = 1;
    const view = render(quiz("loading"));
    start();
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(submitCalls).toHaveLength(0);
    view.rerender(quiz("v2"));
    start();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
    expect(screen.getByText("01:00")).toBeInTheDocument();
  });

  it("an unanswered submit sends nothing and lists the missing questions", () => {
    renderStartAnd(() => fireEvent.click(submitButton()));
    expect(submitCalls).toHaveLength(0);
    expect(screen.getByRole("alert")).toHaveTextContent("quiz.mustAnswerAll");
  });

  it("a double click on submit sends one request; the server's review then shows", async () => {
    render(quiz()); start(); answer();
    const button = submitButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); });
    expect(submitCalls).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /quiz\.submit/ })).toBeNull();
    expect(screen.getByText("quiz.reviewAnswers")).toBeInTheDocument();
    expect(screen.getByText("quiz.result.excellent")).toBeInTheDocument();
  });

  it("the auto submit at time-up sends exactly one request", async () => {
    vi.useFakeTimers();
    timeLimit = 1;
    render(quiz()); start(); answer();
    await act(async () => { vi.advanceTimersByTime(59_000); });
    expect(submitCalls).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1_000); });
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(submitCalls).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); });
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(submitCalls).toHaveLength(1);
  });

  it("no verdict is shown before the submit", () => {
    render(quiz()); start(); answer();
    expect(screen.queryByText("quiz.result.excellent")).toBeNull();
    expect(document.querySelector(".bg-ui-good-bg, .bg-ui-bad-bg")).toBeNull();
  });
});

function renderStartAnd(then: () => void) {
  render(quiz());
  start();
  then();
}

describe("server start record (SEC-3), v2", () => {
  it("start tells the server once, like v1, never while the config loads", () => {
    timeLimit = 1;
    const view = render(quiz("loading"));
    start();
    expect(startCalls).toHaveLength(0);
    view.rerender(quiz("v2"));
    start();
    expect(startCalls).toEqual([{ courseId: 3, assessmentId: 10 }]);
  });
});
