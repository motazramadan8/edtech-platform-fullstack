import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The quiz page with its API hooks mocked: one MCQ question, an optional time limit, and a submit mutation whose
   server answer we release by hand (so a request can be "in flight" while the user clicks again). */

const submitCalls: unknown[] = [];
const treeAsked: boolean[] = [];
const startCalls: unknown[] = [];
let releaseSubmit: () => void = () => {};
let readFails: number | null = null; // the exam is read again and that read fails with this status (the loaded exam stays in the cache)
let failWith: unknown = null; // the submit fails at once with this error
let timeLimit: number | null = null;
let rules: Record<string, unknown> = {}; // optional assessment payload fields (availability, last_attempt)
let startResult: unknown = {}; // what the start request resolves with (RTK shape: { data } or { error })

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: "3rdParty", init: () => {} } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/video/Watermark", () => ({ MovingWatermark: () => null }));
vi.mock("@/lib/watermark", () => ({ watermarkText: () => "" }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: { id: 1, phone_number: "01000000000" } }) }));
vi.mock("@/services/coursesApi", () => ({
  useGetCourseQuery: () => ({ data: { id: 3, title: "Course" } }),
  // v2 only (skipped in v1): the tree names the exam's unit; v1 must never ask for it
  useGetCourseTreeQuery: (_id: number, opts: { skip?: boolean }) => { treeAsked.push(!opts?.skip); return { data: undefined }; },
  useGetAssessmentDirectQuery: () => ({
    isLoading: false,
    isError: readFails !== null && submitCalls.length > 0,
    error: readFails !== null && submitCalls.length > 0 ? { status: readFails, data: {} } : undefined,
    data: {
      id: 10, title: "Quiz", description: "", assessment_type: "QUIZ", time_limit: timeLimit, reveal_answers: "AFTER_SUBMIT",
      questions: [{ id: 1, question_type: "MCQ", text: "Q1", image: null, order: 1, max_selections: null, marks: "1.00",
        expected_time_seconds: null, choices: [{ id: 11, text: "A", order: 1 }, { id: 12, text: "B", order: 2 }] }],
      ...rules,
    },
  }),
  useStartAssessmentMutation: () => [(args: unknown) => { startCalls.push(args); return Promise.resolve(startResult); }],
  useSubmitAssessmentMutation: () => [
    (args: unknown) => {
      submitCalls.push(args);
      return {
        unwrap: () => failWith ? Promise.reject(failWith) : new Promise((resolve) => {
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
const OPENED = { data: { started_at: "2026-12-24T10:00:00Z", deadline: null, time_limit: 1 } }; // a confirmed start, no server clock
/** A timed exam opens once the server confirmed the start. */
const startTimed = async () => { start(); await act(async () => { await Promise.resolve(); }); };
const answer = () => fireEvent.click(screen.getByRole("button", { name: /^A$/ }));
const submitButton = () => screen.getAllByRole("button", { name: /quiz\.submit/ })[0];

beforeEach(() => { localStorage.clear(); submitCalls.length = 0; failWith = null; readFails = null; startCalls.length = 0; timeLimit = null; startResult = {}; rules = {}; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the exam waits for the server config", () => {
  it("while the config loads, start does nothing and no timer runs; once it answers, start works", async () => {
    vi.useFakeTimers();
    timeLimit = 1;
    const view = renderQuiz("loading");
    start();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeInTheDocument(); // still the start screen
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(submitCalls).toHaveLength(0);

    view.rerender(quiz("v1"));
    startResult = OPENED;
    await startTimed();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
    expect(screen.getByText("01:00")).toBeInTheDocument();
  });
});

describe("server start record (SEC-3)", () => {
  it("start tells the server once per start, never while the config loads; without a time limit the screen does not wait for it", () => {
    const view = renderQuiz("loading");
    start();
    expect(startCalls).toHaveLength(0);
    view.rerender(quiz("v1"));
    start();
    expect(startCalls).toEqual([{ courseId: 3, assessmentId: 10 }]);
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument(); // active at once
  });
});

describe("a submit names the sitting it belongs to (QA I4)", () => {
  const flush = () => act(async () => { await Promise.resolve(); });

  it("sends the started_at the server's start answered with", async () => {
    startResult = { data: { started_at: "2026-12-24T10:00:00.123456Z", deadline: null, time_limit: null } };
    renderQuiz(); start();
    await flush();
    answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(submitCalls[0]).toMatchObject({ started_at: "2026-12-24T10:00:00.123456Z" });
    await act(async () => { releaseSubmit(); });
  });

  it("sends none when the start has not answered (a retake whose start failed is graded as its own attempt)", async () => {
    startResult = { error: { status: 500 } };
    renderQuiz(); start();
    await flush();
    answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(submitCalls[0]).not.toHaveProperty("started_at");
    await act(async () => { releaseSubmit(); });
  });
});

describe("quiz submission", () => {
  it("(a) a manual submit before time-up sends exactly one request", async () => {
    timeLimit = 1; startResult = OPENED;
    renderQuiz(); await startTimed(); answer();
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
    timeLimit = 1; startResult = OPENED; // minutes
    renderQuiz(); await startTimed(); answer();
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

  it("(c) a reload mid-quiz does not keep the remaining time: it shows the start screen again", async () => {
    // Documents current behaviour (same on main): quiz phase, answers and start time live in memory only.
    timeLimit = 1; startResult = OPENED;
    const first = renderQuiz(); await startTimed(); answer();
    expect(screen.queryByRole("button", { name: "quiz.start" })).toBeNull();
    first.unmount(); // a reload throws away the page state
    renderQuiz();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeInTheDocument();
  });
});

/* SEC-3b: the visible clock counts down to the server's started_at + time limit (from the start response, measured
   against the server's own "now"), so a reload resumes it and a wrong device clock does not change it. */
describe("the exam clock follows the server's start", () => {
  const T0 = Date.parse("2026-03-01T10:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const serverStart = (minutesLimit: number | null, serverNowMs: number, deadline = minutesLimit !== null) => ({
    data: {
      started_at: iso(T0), time_limit: minutesLimit, server_now: iso(serverNowMs),
      deadline: deadline && minutesLimit !== null ? iso(T0 + minutesLimit * 60_000 + 60_000) : null,
    },
  });
  const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  const flush = () => act(async () => { await Promise.resolve(); });

  it("a reload mid-exam resumes the remaining time from the server's start", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 4 * 60_000); // the start was 4 minutes ago (the endpoint returns the same start)
    renderQuiz(); start();
    await flush();
    expect(screen.getByText("06:00")).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText("05:00")).toBeInTheDocument();
  });

  it("a device clock that is hours off does not change the remaining time", async () => {
    fake();
    vi.setSystemTime(T0 + 7 * 3600_000); // the device thinks it is 7 hours later
    timeLimit = 10;
    startResult = serverStart(10, T0 + 4 * 60_000);
    renderQuiz(); start();
    await flush();
    expect(screen.getByText("06:00")).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByText("05:30")).toBeInTheDocument();
  });

  it("a time limit already used up shows time up and auto-submits once, as today", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 10 * 60_000 + 30_000); // inside the grace: the server returns the same start
    renderQuiz(); await startTimed(); answer();
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(submitCalls).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(submitCalls).toHaveLength(1);
  });

  it("no server deadline keeps today's countdown from the page's start", async () => {
    fake();
    timeLimit = 1;
    startResult = serverStart(1, T0 + 50_000, false); // deadline null
    renderQuiz(); start();
    await flush();
    expect(screen.getByText("01:00")).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByText("00:59")).toBeInTheDocument();
  });

  it("no time limit: no clock, as today", async () => {
    fake();
    startResult = serverStart(null, T0);
    renderQuiz(); start();
    await flush();
    expect(screen.queryByText(/^\d\d:\d\d$/)).toBeNull();
  });
});

/* Answers survive a reload (owner decision): the page keeps the answers of the open server start in this browser
   (lib/examDraft.ts) and restores them when the server returns the same start again. */
describe("exam answers survive a reload", () => {
  const T0 = Date.parse("2026-03-01T10:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const serverStart = (minutesLimit: number | null, serverNowMs: number, startedAtMs = T0) => ({
    data: {
      started_at: iso(startedAtMs), time_limit: minutesLimit, server_now: iso(serverNowMs),
      deadline: minutesLimit !== null ? iso(startedAtMs + minutesLimit * 60_000 + 60_000) : null,
    },
  });
  const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  const flush = () => act(async () => { await Promise.resolve(); });
  const drafts = () => Object.keys(localStorage).filter((k) => k.startsWith("examDraft:"));
  const sentAnswers = (i = 0) => (submitCalls[i] as { answers: unknown }).answers;
  const answerA = { 1: { selected_choice_ids: [11], text_answer: "" } };

  beforeEach(() => { localStorage.clear(); });

  /** First visit: start, answer A, then the page is thrown away (a reload or leaving the page). */
  async function answerThenReload() {
    const first = renderQuiz(); start();
    await flush();
    answer();
    expect(drafts()).toEqual([`examDraft:1:3:10:${iso(T0)}`]);
    first.unmount();
  }

  it("a reload mid-exam restores the answers and the time left continues", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 2 * 60_000);
    await answerThenReload();
    startResult = serverStart(10, T0 + 4 * 60_000); // the same open start, 2 minutes later
    renderQuiz(); start();
    await flush();
    expect(screen.getByText("06:00")).toBeInTheDocument();
    fireEvent.click(submitButton()); // the restored answer counts: the submit is not blocked as unanswered
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
  });

  it("a reload inside the grace window auto-submits the restored answers, not an empty attempt", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 9 * 60_000);
    await answerThenReload();
    startResult = serverStart(10, T0 + 10 * 60_000 + 30_000); // time is up, still inside the 60 s grace
    renderQuiz(); start();
    await flush();
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
    await act(async () => { releaseSubmit(); });
    expect(drafts()).toEqual([]);
  });

  it("the timer reaching zero after a reload auto-submits the saved answers", async () => {
    fake();
    timeLimit = 1;
    startResult = serverStart(1, T0 + 10_000);
    await answerThenReload();
    startResult = serverStart(1, T0 + 30_000);
    renderQuiz(); start();
    await flush();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
  });

  it("a new start (after the grace) does not restore old answers, and does not delete them either", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 60_000);
    await answerThenReload();
    const T1 = T0 + 20 * 60_000; // the old start is over: the server made a new one
    startResult = serverStart(10, T1, T1);
    renderQuiz(); start();
    await flush();
    expect(screen.getByText("10:00")).toBeInTheDocument();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0); // nothing is answered in this start
    expect(drafts().sort()).toEqual([`examDraft:1:3:10:${iso(T0)}`, `examDraft:1:3:10:${iso(T1)}`]);
    expect(JSON.parse(localStorage.getItem(`examDraft:1:3:10:${iso(T0)}`)!).answers[1].selectedIds).toEqual([11]);
  });

  it("a successful submit clears the saved answers", async () => {
    startResult = serverStart(null, T0);
    renderQuiz(); start();
    await flush();
    answer();
    expect(drafts()).toHaveLength(1);
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    expect(drafts()).toEqual([]);
  });

  it("a forced sign-out keeps the saved answers; an explicit logout clears them", async () => {
    const { clearLocalSession, logout } = await import("@/lib/session");
    startResult = serverStart(null, T0);
    renderQuiz(); start();
    await flush();
    answer();
    expect(drafts()).toHaveLength(1);
    clearLocalSession(); // what a failed token refresh does
    expect(drafts()).toHaveLength(1);
    await logout(null, () => {});
    expect(drafts()).toEqual([]);
  });

  it("no time limit: no clock, and the answers are restored too", async () => {
    fake();
    startResult = serverStart(null, T0);
    await answerThenReload();
    startResult = serverStart(null, T0 + 3600_000); // an open start without a limit stays the same start
    renderQuiz(); start();
    await flush();
    expect(screen.queryByText(/^\d\d:\d\d$/)).toBeNull();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
  });

  it("without a server start (the request failed) nothing is saved, and the exam works as before", async () => {
    startResult = { error: { status: 500 } };
    renderQuiz(); start();
    await flush();
    answer();
    expect(drafts()).toEqual([]);
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
  });
});

describe("v1 is unchanged by the Exam board work (design fix plan PR 11)", () => {
  it("never asks for the course tree", () => {
    treeAsked.length = 0;
    renderQuiz("v1");
    expect(treeAsked.length).toBeGreaterThan(0);
    expect(treeAsked.every((asked) => !asked)).toBe(true);
  });
});

describe("a sitting in progress resumes after the close date (QA I3)", () => {
  const last = { id: 1, submitted_at: "2020-01-01T00:00:00Z", grade_pct: 50, marks_awarded: "1.00", total_marks: "2.00", gradable_marks: "2.00", passed: null };
  const closed = { is_closed: true, attempts_used: 1, attempts_left: 0, can_start: false, blocked_reason: "closed" };

  it("blocked with a resumable sitting: Start is enabled", () => {
    rules = { last_attempt: last, availability: { ...closed, can_resume: true } };
    renderQuiz();
    expect(screen.getByRole("button", { name: "quiz.last.again" })).toBeEnabled();
  });
  it("blocked without a resumable sitting: Start stays disabled", () => {
    rules = { last_attempt: last, availability: { ...closed, can_resume: false } };
    renderQuiz();
    expect(screen.getByRole("button", { name: "quiz.last.again" })).toBeDisabled();
  });
});

describe("a refused start is shown, never a form that cannot be submitted (QA I1)", () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  const refused = { error: { status: 403, data: { detail: "انتهى موعد هذا الاختبار.", code: "closed" } } };

  it("a 403 from the start call returns to the start screen with the server's reason and no questions", async () => {
    startResult = refused;
    renderQuiz(); start();
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("انتهى موعد هذا الاختبار.");
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();   // no question form
    expect(screen.queryByText("Q1")).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeDisabled();
    expect(submitCalls).toHaveLength(0);
  });

  it("a refusal without a reason falls back to the generic line", async () => {
    startResult = { error: { status: 403, data: {} } };
    renderQuiz(); start();
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("quiz.blocked.refused");
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
  });

  it("a network error or a 5xx is not a refusal: the exam stays open as before", async () => {
    startResult = { error: { status: 500 } };
    renderQuiz(); start();
    await flush();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
  });
});

/* A timed exam's questions come with the server's start: before it the page has only their number. */
describe("a timed exam opens only when the server confirmed the start", () => {
  const Q = [{ id: 1, question_type: "MCQ", text: "Q1", image: null, order: 1, max_selections: null, marks: "1.00",
    expected_time_seconds: null, choices: [{ id: 11, text: "A", order: 1 }, { id: 12, text: "B", order: 2 }] }];
  const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const failed = () => document.querySelector("[data-start-failed]");
  beforeEach(() => { vi.useFakeTimers(); timeLimit = 1; rules = { questions: [], question_count: 7 }; });

  it("shows the number of questions, waits for the start, then the questions that came with it; they stay for the review", async () => {
    let land: (r: unknown) => void = () => {};
    startResult = new Promise((r) => { land = r; });
    renderQuiz();
    expect(screen.getByText("7")).toBeInTheDocument();
    start(); await settle(5000);
    const button = screen.getByRole("button", { name: "quiz.starting" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(startCalls).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    await act(async () => { land({ data: { ...OPENED.data, questions: Q } }); });
    expect(screen.getByText("01:00")).toBeInTheDocument();   // the page's own clock starts here, not at the click
    answer(); fireEvent.click(submitButton());
    expect((submitCalls[0] as { answers: unknown }).answers).toEqual({ 1: { selected_choice_ids: [11], text_answer: "" } });
    await act(async () => { releaseSubmit(); });
    expect(screen.getByText("Q1")).toBeInTheDocument();
  });
  it("no answer or an error: says so, stays closed, and trying again opens it", async () => {
    startResult = { error: { status: "FETCH_ERROR" } };
    renderQuiz(); start(); await settle();
    expect(failed()).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    startResult = { data: { ...OPENED.data, questions: Q } };
    fireEvent.click(screen.getByRole("button", { name: "quiz.startAgain" }));
    expect(failed()).toBeNull();
    await settle();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
    expect(startCalls).toHaveLength(2);
    for (let i = 0; i < 61; i++) await settle(1000);   // the time runs from the start that worked
    expect(submitCalls).toHaveLength(1);
  });
  it("a start that never answers ends in the same message; its late answer opens nothing by itself", async () => {
    let land: (r: unknown) => void = () => {};
    startResult = new Promise((r) => { land = r; });
    renderQuiz(); start(); await settle(20_000);
    expect(failed()).not.toBeNull();
    await act(async () => { land({ data: { ...OPENED.data, questions: Q } }); });
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.startAgain" })).toBeEnabled();
  });
  it("refused: the server's reason, no questions", async () => {
    startResult = { error: { status: 403, data: { detail: "closed now", code: "closed" } } };
    renderQuiz(); start(); await settle();
    expect(screen.getByText("closed now")).toBeInTheDocument();
    expect(failed()).toBeNull();
  });
});

/* The time is up and the submit fails: before, the page sent it again at once, about 8 times a second, with no end. */
describe("a failing auto submit is not repeated without a pause", { timeout: 20_000 }, () => {
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  async function timeUp(error: unknown) {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    failWith = error;
    timeLimit = 1; startResult = OPENED;
    renderQuiz(); await startTimed(); answer();
    for (let i = 0; i < 60; i++) await pass(1000);
    await pass(10);
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it("no connection: 2, 5, 10 s apart, says so, and the answers arrive when it is back", async () => {
    await timeUp({ status: "FETCH_ERROR" });
    expect(submitCalls).toHaveLength(1);
    expect(screen.getByText(/quiz\.sendRetrying/)).toBeInTheDocument();
    await pass(1900); expect(submitCalls).toHaveLength(1);
    await pass(200); expect(submitCalls).toHaveLength(2);
    await pass(5000); expect(submitCalls).toHaveLength(3);
    failWith = null;
    await pass(9000); expect(submitCalls).toHaveLength(3);
    await pass(1100); expect(submitCalls).toHaveLength(4);
    await act(async () => { releaseSubmit(); });
    await pass(120_000);
    expect(submitCalls).toHaveLength(4);
    expect(screen.queryByText(/quiz\.sendRetrying/)).toBeNull();
    const took = submitCalls.map((c) => (c as { duration_seconds: number }).duration_seconds);
    expect(took).toEqual([took[0], took[0], took[0], took[0]]);   // the same time each try
    expect((submitCalls[3] as { answers: unknown }).answers).toEqual({ 1: { selected_choice_ids: [11], text_answer: "" } });
  });
  it("the answers are locked when the time is up: a later try sends them as they were", async () => {
    await timeUp({ status: "FETCH_ERROR" });
    expect(document.querySelector("[data-exam-question]")).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: /^B$/, hidden: true }));
    await pass(2100);
    expect(submitCalls).toHaveLength(2);
    expect((submitCalls[1] as { answers: unknown }).answers).toEqual({ 1: { selected_choice_ids: [11], text_answer: "" } });
  });
  it.each([500, 429, 403])("the exam stays on screen while it waits, also when reading it again fails (%i)", async (status) => {
    readFails = status;
    await timeUp({ status: "FETCH_ERROR" });
    expect(screen.getByText(/quiz\.sendRetrying/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "quiz.sendNow" })).toBeInTheDocument();
    expect(screen.queryByText("quiz.notFound")).toBeNull();
  });
  it("send now does not wait", async () => {
    await timeUp({ status: 500 });
    failWith = null;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "quiz.sendNow" })); });
    expect(submitCalls).toHaveLength(2);
    await act(async () => { releaseSubmit(); });
  });
  it("a refusal stops it: the server's reason and the link to the results", async () => {
    await timeUp({ status: 403, data: { detail: "already handed in", code: "attempts_used_up" } });
    await pass(300_000);
    expect(submitCalls).toHaveLength(1);
    expect(screen.getByText(/already handed in/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "quiz.myResults" })).toHaveAttribute("href", "/results");
  });
  it("a refusal before the time is up does not stop the submit at the end", async () => {
    vi.useFakeTimers();
    failWith = { status: 400, data: { answers: "bad" } };
    timeLimit = 1; startResult = OPENED;
    renderQuiz(); await startTimed(); answer();
    await act(async () => { fireEvent.click(submitButton()); });
    expect(screen.getByText(/^bad/)).toBeInTheDocument();
    for (let i = 0; i < 61; i++) await pass(1000);
    expect(submitCalls).toHaveLength(2);
  });
});
