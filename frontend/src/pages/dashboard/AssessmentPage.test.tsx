import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The quiz page with its API hooks mocked: one MCQ question, an optional time limit, and a submit mutation whose
   server answer we release by hand (so a request can be "in flight" while the user clicks again). */

const submitCalls: unknown[] = [];
const startCalls: unknown[] = [];
let releaseSubmit: () => void = () => {};
let timeLimit: number | null = null;

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: "3rdParty", init: () => {} } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/video/Watermark", () => ({ MovingWatermark: () => null }));
vi.mock("@/lib/watermark", () => ({ watermarkText: () => "" }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: { id: 1, phone_number: "01000000000" } }) }));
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
            gradable_marks: "1.00", total_marks: "1.00", submitted_at: "", review: [] });
        }),
      };
    },
  ],
}));

const { default: AssessmentPage } = await import("./AssessmentPage");
const { UiVersionContext } = await import("@/lib/uiVersion");

function quiz(version: "loading" | "v1" = "v1") {
  return (
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={["/courses/3/assessments/10"]}>
        <Routes><Route path="/courses/:courseId/assessments/:assessmentId" element={<AssessmentPage />} /></Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>
  );
}
function renderQuiz(version: "loading" | "v1" = "v1") {
  return render(quiz(version));
}
const start = () => fireEvent.click(screen.getByRole("button", { name: "quiz.start" }));
const answer = () => fireEvent.click(screen.getByRole("button", { name: /^A$/ }));
const submitButton = () => screen.getAllByRole("button", { name: /quiz\.submit/ })[0];

beforeEach(() => { submitCalls.length = 0; startCalls.length = 0; timeLimit = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the exam waits for the server config", () => {
  it("while the config loads, start does nothing and no timer runs; once it answers, start works", () => {
    vi.useFakeTimers();
    timeLimit = 1;
    const view = renderQuiz("loading");
    start();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeInTheDocument(); // still the start screen
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(submitCalls).toHaveLength(0);

    view.rerender(quiz("v1"));
    start();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
    expect(screen.getByText("01:00")).toBeInTheDocument();
  });
});

describe("server start record (SEC-3)", () => {
  it("start tells the server once per start, never while the config loads; the screen does not wait for it", () => {
    timeLimit = 1;
    const view = renderQuiz("loading");
    start();
    expect(startCalls).toHaveLength(0);
    view.rerender(quiz("v1"));
    start();
    expect(startCalls).toEqual([{ courseId: 3, assessmentId: 10 }]);
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument(); // active at once
  });
});

describe("quiz submission", () => {
  it("(a) a manual submit before time-up sends exactly one request", async () => {
    timeLimit = 1;
    renderQuiz(); start(); answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); });
    expect(screen.queryByRole("button", { name: /quiz\.submit/ })).toBeNull(); // result screen
    expect(submitCalls).toHaveLength(1);
  });

  it("(b) a double click on submit sends one request", async () => {
    renderQuiz(); start(); answer();
    const button = submitButton();
    fireEvent.click(button);
    fireEvent.click(button); // second click while the first request is still in flight
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); });
    expect(submitCalls).toHaveLength(1);
  });

  it("(d) the auto-submit at time-up sends exactly one request", async () => {
    vi.useFakeTimers();
    timeLimit = 1; // minutes
    renderQuiz(); start(); answer();
    await act(async () => { vi.advanceTimersByTime(59_000); });
    expect(submitCalls).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1_000); });
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(submitCalls).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(5_000); }); // request still in flight: no second submit
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); });
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(submitCalls).toHaveLength(1);
  });

  it("(c) a reload mid-quiz does not keep the remaining time: it shows the start screen again", () => {
    // Documents current behaviour (same on main): quiz phase, answers and start time live in memory only.
    timeLimit = 1;
    const first = renderQuiz(); start(); answer();
    expect(screen.queryByRole("button", { name: "quiz.start" })).toBeNull();
    first.unmount(); // a reload throws away the page state
    renderQuiz();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeInTheDocument();
  });
});
