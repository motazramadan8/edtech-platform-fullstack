import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The redesigned exam screens (ui_v2) keep every rule of the current ones (AssessmentPage.test.tsx): nothing starts
   before the config, one submit, the time-up auto submit, verdicts only from the server's review after submission.
   The watermark is the real component: on these screens it is rendered into document.body. */

const submitCalls: unknown[] = [];
const startCalls: unknown[] = [];
const confirmed: boolean[] = []; // what the page answered a recording that waits for the start
let releaseSubmit: () => void = () => {};
let readFails: number | null = null; // the exam is read again and that read fails with this status (the loaded exam stays in the cache)
let failWith: unknown = null; // the submit fails at once with this error
let timeLimit: number | null = null;
let rules: Record<string, unknown> = {}; // optional assessment rules (#105)
let submitExtra: Record<string, unknown> = {}; // overrides of the submit answer
let refreshFails: false | number | string = false; // the read after the submit fails (the cached exam stays)
let startResult: unknown = {}; // what the start request resolves with (RTK shape: { data } or { error })

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: "3rdParty", init: () => {} } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div id="layout">{children}</div> }));
// v2 draws the focus layout (Exam board): the page, with its bar, inside #layout like the shell before
vi.mock("@/components/dashboard/v2/FocusShellV2", () => ({
  FocusShellV2: ({ bar, children }: { bar: ReactNode; children: ReactNode }) => <div id="layout" data-shell="focus">{bar}{children}</div>,
}));
// the recorder has its own tests (speaking.test.tsx); here only what it tells the page
vi.mock("./v2/speaking/SpeakingQuestionV2", () => ({
  SpeakingQuestionV2: ({ question, onChange, onPaused, confirmStart }: { question: { id: number }; onChange: (a: unknown) => void; onPaused?: (id: number, on: boolean) => void; confirmStart?: () => Promise<boolean> }) => (
    <div data-testid="speaking">
      <button onClick={() => onPaused?.(question.id, true)}>pause</button>
      <button onClick={() => onPaused?.(question.id, false)}>unpause</button>
      <button onClick={() => void confirmStart?.().then((ok) => confirmed.push(ok))}>confirm</button>
      <button onClick={() => onChange({ selectedIds: [], text: "", recordingId: 77 })}>uploaded</button>
    </div>
  ),
}));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ isError: false, refetch: () => {} }) }));
vi.mock("@/lib/watermark", () => ({ watermarkText: () => "Fixture Student · 01000000001" }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: { id: 1, phone_number: "01000000001" } }) }));
vi.mock("@/services/coursesApi", () => ({
  useGetCourseQuery: () => ({ data: { id: 3, title: "Course" } }),
  // the course tree names the unit of assessment 10
  useGetCourseTreeQuery: () => ({ data: { course_id: 3, has_access: true, items: [
    { placement_id: 1, kind: "module", order: 1, item: { id: 31, title: "Fixture unit" }, children: [
      { placement_id: 2, kind: "assessment", order: 2, item: { id: 10, title: "Quiz" }, children: [] }] }] } }),
  useGetAssessmentDirectQuery: () => ({
    isLoading: false,
    isError: (readFails !== null || !!refreshFails) && submitCalls.length > 0,
    error: (readFails !== null || refreshFails) && submitCalls.length > 0 ? { status: readFails ?? refreshFails, data: {} } : undefined,
    refetch: refetchAssessment,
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
            gradable_marks: "1.00", total_marks: "1.00", submitted_at: "",
            review: [{ question_id: 1, is_correct: true, marks: "1.00", marks_awarded: "1.00", selected_ids: [11], correct_choice_ids: [11] }], ...submitExtra });
        }),
      };
    },
  ],
}));

const refetchAssessment = vi.fn();
const { default: AssessmentPage } = await import("./AssessmentPage");
const { UiVersionContext } = await import("@/lib/uiVersion");

function quiz(version: "loading" | "v1" | "v2" = "v2") {
  return (
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={["/courses/3/assessments/10"]}>
        <Routes><Route path="/courses/:courseId/assessments/:assessmentId" element={<AssessmentPage />} /></Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>
  );
}
const start = () => fireEvent.click(screen.getByRole("button", { name: "quiz.start" }));
const OPENED = { data: { started_at: "2026-12-24T10:00:00Z", deadline: null, time_limit: 1 } }; // a confirmed start, no server clock
/** A timed exam opens once the server confirmed the start. */
const startTimed = async () => { start(); await act(async () => { await Promise.resolve(); }); };
const answer = () => fireEvent.click(screen.getByRole("button", { name: /^A$/ }));
const submitButton = () => screen.getAllByRole("button", { name: /quiz\.submit/ })[0];
const watermarks = () => [...document.body.querySelectorAll<HTMLElement>('div[aria-hidden][dir="ltr"]')].filter((el) => el.querySelector(".grid-cols-3"));

beforeEach(() => { localStorage.clear(); submitCalls.length = 0; failWith = null; readFails = null; startCalls.length = 0; confirmed.length = 0; timeLimit = null; startResult = {}; rules = {}; submitExtra = {}; refreshFails = false; });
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
  it("while the config loads, start does nothing and no timer runs (the current screen shows meanwhile)", async () => {
    vi.useFakeTimers();
    timeLimit = 1;
    const view = render(quiz("loading"));
    start();
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(submitCalls).toHaveLength(0);
    view.rerender(quiz("v2"));
    startResult = OPENED;
    await startTimed();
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

  it("answer details not open yet: the grade shows, the questions and answers do not", async () => {
    submitExtra = { review: [], details_hidden: true, details_open_at: null };
    render(quiz()); start(); answer();
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    expect(screen.getByText("quiz.result.excellent")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("results.detailsOnRelease");
    expect(screen.queryByText("quiz.reviewAnswers")).toBeNull();
    expect(screen.queryByText("A")).toBeNull();
  });

  it("the auto submit at time-up sends exactly one request", async () => {
    vi.useFakeTimers();
    timeLimit = 1; startResult = OPENED;
    render(quiz()); await startTimed(); answer();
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

describe("a recording waits for the start of the exam", () => {
  const SPEAKING = { questions: [{ id: 1, question_type: "SPEAKING", text: "Read", image: null, order: 1, max_selections: null,
    marks: "1.00", expected_time_seconds: null, choices: [], speaking: { max_attempts: 3 } }] };
  const OK = { data: { started_at: "2026-12-24T10:00:00Z", deadline: null, time_limit: null } };
  const confirm = () => act(async () => { fireEvent.click(screen.getByText("confirm")); });

  it("a slow start: nothing is confirmed before it answers, and it is asked once", async () => {
    rules = SPEAKING;
    let land: (r: unknown) => void = () => {};
    startResult = new Promise((r) => { land = r; });
    render(quiz()); start();
    await confirm();
    expect(confirmed).toEqual([]);
    await act(async () => { land(OK); });
    expect(confirmed).toEqual([true]);
    expect(startCalls).toHaveLength(1);
  });
  it("a failed start is asked again; while it keeps failing nothing is confirmed", async () => {
    rules = SPEAKING;
    startResult = { error: { status: "FETCH_ERROR" } };
    render(quiz()); start();
    await confirm();
    expect([confirmed, startCalls.length]).toEqual([[false], 2]);
    startResult = OK;
    await confirm();
    expect([confirmed, startCalls.length]).toEqual([[false, true], 3]);
    await confirm();
    expect([confirmed, startCalls.length]).toEqual([[false, true, true], 3]);   // confirmed: not asked again
  });
  it("a refused start is not confirmed: back to the start screen with the reason", async () => {
    rules = SPEAKING;
    startResult = { error: { status: "FETCH_ERROR" } };
    render(quiz()); start();
    await act(async () => {});
    startResult = { error: { status: 403, data: { code: "closed", detail: "closed now" } } };
    await confirm();
    expect(confirmed).toEqual([false]);
    expect(screen.getByText("closed now")).toBeInTheDocument();
  });
});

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

/* Answers survive a reload, v2 (the same page state as v1: AssessmentPage.test.tsx has the same cases). */
describe("ui_v2 exam: answers survive a reload", () => {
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

  async function answerThenReload() {
    const first = render(quiz()); start();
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
    startResult = serverStart(10, T0 + 4 * 60_000);
    render(quiz()); start();
    await flush();
    expect(screen.getByText("06:00")).toBeInTheDocument();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
  });

  it("a reload inside the grace window auto-submits the restored answers, not an empty attempt", async () => {
    fake();
    timeLimit = 10;
    startResult = serverStart(10, T0 + 9 * 60_000);
    await answerThenReload();
    startResult = serverStart(10, T0 + 10 * 60_000 + 30_000);
    render(quiz()); start();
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
    render(quiz()); start();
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
    const T1 = T0 + 20 * 60_000;
    startResult = serverStart(10, T1, T1);
    render(quiz()); start();
    await flush();
    expect(screen.getByText("10:00")).toBeInTheDocument();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0);
    expect(drafts().sort()).toEqual([`examDraft:1:3:10:${iso(T0)}`, `examDraft:1:3:10:${iso(T1)}`]);
    expect(JSON.parse(localStorage.getItem(`examDraft:1:3:10:${iso(T0)}`)!).answers[1].selectedIds).toEqual([11]);
  });

  it("a successful submit clears the saved answers; so does an explicit logout, not a forced sign-out", async () => {
    const { clearLocalSession, logout } = await import("@/lib/session");
    startResult = serverStart(null, T0);
    render(quiz()); start();
    await flush();
    answer();
    expect(drafts()).toHaveLength(1);
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    expect(drafts()).toEqual([]);

    cleanup();
    render(quiz()); start();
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
    startResult = serverStart(null, T0 + 3600_000);
    render(quiz()); start();
    await flush();
    expect(screen.queryByText(/^\d\d:\d\d$/)).toBeNull();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(sentAnswers()).toEqual(answerA);
  });
});

/* Exam board (design fix plan PR 11): focus layout, the unit in the kind chip and the breadcrumb, wording. */
describe("ui_v2 exam start: Exam board", () => {
  it("focus layout with the bar; the unit in the chip and in the breadcrumb; the quiz keeps its start wording", () => {
    timeLimit = 30;
    const { container } = render(quiz());
    expect(container.querySelector('[data-shell="focus"]')).not.toBeNull();
    expect(container.querySelector("[data-unit]")).toHaveTextContent("Fixture unit");
    expect(container.querySelector('a[href="/courses/3/modules/31"]')).toHaveTextContent("Fixture unit");
    expect(screen.getByText("quiz.duration")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /quiz\.start$/ })).toBeInTheDocument();
    expect(screen.queryByText("quiz.startExam")).toBeNull();
  });
});

describe("ui_v2 exam start: the assessment's rules (#105), each only when set", () => {
  const tiles = (c: HTMLElement) => [...c.querySelectorAll("[data-tile]")].map((x) => x.getAttribute("data-tile"));
  it("questions, duration, attempts and pass mark tiles, and the closing line", () => {
    timeLimit = 30;
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
    rules = { max_attempts: 2, pass_mark_pct: 50, closes_at: later };
    const { container } = render(quiz());
    expect(tiles(container)).toEqual(["questions", "duration", "attempts", "pass-mark"]);
    expect(container.querySelector('[data-tile="pass-mark"]')).toHaveTextContent("50%");
    expect(container.querySelector('[data-tile="attempts"]')).toHaveTextContent("2");
    expect(container.querySelector("[data-closes]")).toHaveAttribute("data-closes", "quiz.closesOn");
  });
  it("the server says it cannot start: Start disabled, the reason shown, nothing sent", () => {
    for (const reason of ["closed", "attempts_used_up"] as const) {
      rules = { max_attempts: 1, availability: { can_start: false, blocked_reason: reason } };
      const { container, unmount } = render(quiz());
      expect(container.querySelector("[data-blocked]")).toHaveAttribute("data-blocked", reason);
      const button = screen.getByRole("button", { name: "quiz.start" });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(startCalls).toHaveLength(0);
      unmount();
    }
  });
  it("can start (or no availability from the server): Start enabled, no reason", () => {
    rules = { availability: { can_start: true, blocked_reason: null } };
    const { container } = render(quiz());
    expect(container.querySelector("[data-blocked]")).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeEnabled();
  });
  it("no rules: the questions and duration tiles only, no closing line (as before)", () => {
    timeLimit = 30;
    const { container } = render(quiz());
    expect(tiles(container)).toEqual(["questions", "duration"]);
    expect(container.querySelector("[data-closes]")).toBeNull();
  });
});

describe("ui_v2 exam start: coming back to a finished exam shows the last result", () => {
  const last = { id: 5, submitted_at: "2026-12-20T10:00:00Z", grade_pct: 80, marks_awarded: "4.00", gradable_marks: "5.00",
    total_marks: "5.00", review_status: "AUTO", pending_count: 0, passed: true };
  it("last score, attempts left and a Try again button that still starts a new attempt", () => {
    rules = { max_attempts: 3, last_attempt: last, availability: { can_start: true, blocked_reason: null, attempts_left: 2, attempts_used: 1 } };
    const { container } = render(quiz());
    expect(container.querySelector("[data-last-result]")).toHaveTextContent("quiz.last.score");
    expect(container.querySelector("[data-attempts-left]")).toHaveAttribute("data-attempts-left", "2");
    const again = screen.getByRole("button", { name: "quiz.last.again" });
    expect(again).toBeEnabled();
    fireEvent.click(again);
    expect(startCalls).toHaveLength(1);
  });
  it("attempts used up: the result stays visible, Try again is disabled with the reason", () => {
    rules = { max_attempts: 1, last_attempt: last, availability: { can_start: false, blocked_reason: "attempts_used_up", attempts_left: 0, attempts_used: 1 } };
    const { container } = render(quiz());
    expect(container.querySelector("[data-last-result]")).not.toBeNull();
    expect(container.querySelector("[data-blocked]")).toHaveAttribute("data-blocked", "attempts_used_up");
    expect(screen.getByRole("button", { name: "quiz.last.again" })).toBeDisabled();
  });
  it("no earlier attempt: the plain start screen, as before", () => {
    const { container } = render(quiz());
    expect(container.querySelector("[data-last-result]")).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeEnabled();
  });
});

describe("a sitting in progress resumes after the close date (QA I3)", () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  const closed = { is_closed: true, attempts_used: null, attempts_left: null, can_start: false, blocked_reason: "closed" };

  it("closed with a resumable sitting: Start is enabled, no blocked line, and it calls the start (resume) path", async () => {
    rules = { closes_at: "2020-01-01T00:00:00Z", availability: { ...closed, can_resume: true } };
    startResult = { data: { started_at: "2020-01-01T00:00:00Z", deadline: null, time_limit: null } };
    const { container } = render(quiz());
    expect(container.querySelector("[data-blocked]")).toBeNull();
    start();
    await flush();
    expect(startCalls).toEqual([{ courseId: 3, assessmentId: 10 }]);
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
  });

  it("closed without a resumable sitting stays blocked and never calls start", () => {
    rules = { closes_at: "2020-01-01T00:00:00Z", availability: { ...closed, can_resume: false } };
    const { container } = render(quiz());
    expect(container.querySelector("[data-blocked]")).toHaveAttribute("data-blocked", "closed");
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeDisabled();
    expect(startCalls).toHaveLength(0);
  });

  it("an older server payload without can_resume keeps the blocked behaviour", () => {
    rules = { availability: closed };
    const { container } = render(quiz());
    expect(container.querySelector("[data-blocked]")).toHaveAttribute("data-blocked", "closed");
  });
});

describe("a refused start is shown, never a form that cannot be submitted (QA I1)", () => {
  const flush = () => act(async () => { await Promise.resolve(); });

  it("a 403 from the start call shows the server's reason on the start screen and no questions", async () => {
    startResult = { error: { status: 403, data: { detail: "استنفدت عدد المحاولات المسموح بها لهذا الاختبار.", code: "attempts_used_up" } } };
    const { container } = render(quiz());
    start();
    await flush();
    expect(container.querySelector("[data-start-refused]")).toHaveTextContent("استنفدت عدد المحاولات المسموح بها لهذا الاختبار.");
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeDisabled();
    expect(submitCalls).toHaveLength(0);
  });

  it("a 500 is not a refusal: the exam stays open as before", async () => {
    startResult = { error: { status: 500 } };
    render(quiz());
    start();
    await flush();
    expect(screen.getByRole("button", { name: /^A$/ })).toBeInTheDocument();
  });
});

describe("ui_v2 exam: the grade after the submit covers the Speaking answers (QA SP1)", () => {
  const ring = () => document.querySelector('span[dir="ltr"].text-ui-ink-muted')!.textContent;
  // two wrong written questions, 7.7 of 10 for Speaking
  const auto = { score: 0, total_scoreable: 2, score_pct: 0, marks_awarded: "0.00", gradable_marks: "4.00", total_marks: "14.00" };
  const last = { id: 1, submitted_at: "2026-12-24T10:00:00Z", grade_pct: 55, marks_awarded: "7.70", gradable_marks: "4.00", total_marks: "14.00",
    review_status: "REVIEWED", pending_count: 0, passed: null };
  const submit = async () => {
    const view = render(quiz()); start(); answer();
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    return view;
  };

  it("a final grade in the submit answer shows as marks and its percentage, not a count of written questions", async () => {
    submitExtra = { ...auto, review_status: "REVIEWED", score_pct: 55, marks_awarded: "7.70", gradable_marks: "14.00" };
    await submit();
    expect(screen.getByText("55%")).toBeInTheDocument();
    expect(ring()).toBe("7.7/14");
    expect(screen.queryByText("quiz.scoreNote")).toBeNull();
    expect(screen.getByText("quiz.result.good")).toBeInTheDocument();
  });

  it("the AI finishes after the submit: the page takes the final grade of this attempt", async () => {
    submitExtra = { ...auto, review_status: "PENDING" };
    const view = await submit();
    expect(ring()).toBe("0/2");
    rules = { last_attempt: last };
    view.rerender(quiz());
    expect(screen.getByText("55%")).toBeInTheDocument();
    expect(ring()).toBe("7.7/14");
  });

  it("the last result of another attempt, or one still waiting, changes nothing", async () => {
    submitExtra = { ...auto, review_status: "PENDING" };
    const view = await submit();
    for (const other of [{ ...last, id: 2 }, { ...last, review_status: "PENDING", pending_count: 1 }]) {
      rules = { last_attempt: other };
      view.rerender(quiz());
      expect(ring()).toBe("0/2");
    }
  });
});

describe("ui_v2 exam: out of speaking minutes (QA B1)", () => {
  const speaking = (minutes_used_up: boolean) => ({ id: 2, question_type: "SPEAKING", text: "Read aloud", image: null, order: 2,
    max_selections: null, marks: "10.00", expected_time_seconds: null, choices: [], speaking: { minutes_used_up } });
  const mcq = { id: 1, question_type: "MCQ", text: "Q1", image: null, order: 1, max_selections: null, marks: "1.00",
    expected_time_seconds: null, choices: [{ id: 11, text: "A", order: 1 }, { id: 12, text: "B", order: 2 }] };
  const open = (usedUp: boolean) => { rules = { questions: [mcq, speaking(usedUp)] }; render(quiz()); start(); };
  const toSpeaking = () => fireEvent.click(screen.getByRole("button", { name: /quiz\.next/ }));

  it("minutes already used up: the exam is submitted without a recording", () => {
    open(true); answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect((submitCalls[0] as { answers: Record<string, unknown> }).answers[2]).toBeUndefined();   // the server applies the policy
  });

  it("minutes that run out during the exam count too; the other questions are still required", () => {
    open(false); toSpeaking();
    fireEvent.click(screen.getByRole("button", { name: "pause" }));
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0);   // question 1 has no answer
    answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
  });

  it("with minutes left the recording is still required", () => {
    open(false); answer();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "pause" }));
    fireEvent.click(screen.getByRole("button", { name: "unpause" }));   // the owner gave more minutes
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0);
  });
});

describe("ui_v2 exam: the start asks for the speaking minutes again (QA G2)", () => {
  const speaking = { id: 2, question_type: "SPEAKING", text: "Read aloud", image: null, order: 1, max_selections: null, marks: "10.00",
    expected_time_seconds: null, choices: [], speaking: { minutes_used_up: true } };
  const begin = async () => { refetchAssessment.mockClear(); render(quiz()); await act(async () => { start(); }); };

  it("an exam with a Speaking question loads its questions again after the start", async () => {
    rules = { questions: [speaking] };
    await begin();
    expect(refetchAssessment).toHaveBeenCalledTimes(1);
  });
  it("an exam without one makes no extra request", async () => {
    await begin();
    expect(refetchAssessment).not.toHaveBeenCalled();
  });
});

describe("a Speaking question on the current screens (ui_v2 off, or the config request failed)", () => {
  const SPEAKING = { id: 2, question_type: "SPEAKING", text: "Say it", image: null, order: 2, max_selections: null, marks: "10.00", expected_time_seconds: null, choices: [],
    speaking: { reference_text: "x", max_attempts: 3, max_recording_seconds: 30, criteria_points: {} } };
  it("never starts an exam it cannot draw: a message and a reload, no start call", () => {
    rules = { questions: [SPEAKING] };
    render(quiz("v1"));
    expect(screen.getByRole("alert")).toHaveTextContent("quiz.speakingBlocked");
    expect(screen.getByRole("button", { name: "quiz.speakingReload" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "quiz.start" })).toBeNull();
    expect(startCalls).toEqual([]);
  });
  it("the redesigned screens start it; other exams start on the current ones; nothing is said while the config loads", () => {
    rules = { questions: [SPEAKING] };
    const { unmount } = render(quiz("v2"));
    expect(screen.getByRole("button", { name: "quiz.start" })).toBeTruthy();
    unmount();
    const loading = render(quiz("loading"));
    expect(screen.queryByText("quiz.speakingBlocked")).toBeNull();
    loading.unmount();
    rules = {};
    render(quiz("v1"));
    expect(screen.queryByText("quiz.speakingBlocked")).toBeNull();
    expect(screen.getByRole("button", { name: /quiz\.start/ })).toBeTruthy();
  });
  const RESUME = { is_closed: false, attempts_used: 0, attempts_left: 1, can_start: true, blocked_reason: null, can_resume: true };
  const running = (latest: number | null) => ({ ...SPEAKING, speaking: { ...SPEAKING.speaking, latest_recording_id: latest } });
  it.each([[7, "quiz.speakingSaved"], [null, "quiz.speakingNoRecorder"]])("a running exam can be finished there (recording on the server: %s)", async (latest, note) => {
    rules = { questions: [running(latest)], availability: RESUME };
    render(quiz("v1"));
    fireEvent.click(screen.getByRole("button", { name: "quiz.speakingContinue" }));   // straight into the exam: it is running
    expect(startCalls).toHaveLength(1);
    await act(async () => {});
    expect(screen.getByText(note)).toBeTruthy();
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(submitCalls[0]).toMatchObject({ answers: {} });   // the server takes the newest recording itself
  });
  it("a finished exam keeps its last score, with the message in place of Start", () => {
    rules = { questions: [SPEAKING], last_attempt: { score_pct: 80, marks_awarded: "8.00", total_marks: "10.00", gradable_marks: "10.00", passed: true, submitted_at: "2026-12-24T10:00:00Z", pending_review: false } };
    const { container } = render(quiz("v1"));
    expect(container.querySelector("[data-last-result]")).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent("quiz.speakingBlocked");
    expect(screen.queryByRole("button", { name: "quiz.last.again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "quiz.speakingContinue" })).toBeNull();
  });
  it("the redesigned screens count a recording the server holds as the answer, and still ask for a missing one", async () => {
    rules = { questions: [running(7)] };
    const { unmount } = render(quiz("v2"));
    start(); await act(async () => {});
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    unmount();
    submitCalls.length = 0;
    rules = { questions: [running(null)] };
    render(quiz("v2"));
    start(); await act(async () => {});
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(0);
  });
  it("a new sitting never counts the recording of the one just submitted, even while the cached exam still names it", async () => {
    rules = { questions: [running(7)] };
    render(quiz("v2"));
    start(); await act(async () => {});
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    fireEvent.click(screen.getByRole("button", { name: /quiz\.(retry|last\.again|tryAgain)/ }));   // the cache still says 7
    fireEvent.click(screen.getByRole("button", { name: /quiz\.(start|last\.again)/ })); await act(async () => {});
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
  });
});

describe("the exam cannot be read again after an accepted submit", () => {
  const submitted = async (version: "v1" | "v2", status: number | string) => {
    refreshFails = status;
    render(quiz(version));
    fireEvent.click(screen.getByRole("button", { name: /quiz\.start/ })); await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^A$/ }));
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
  };
  it.each([["v1", "FETCH_ERROR"], ["v2", "FETCH_ERROR"], ["v1", 503], ["v2", 404]] as const)("%s, %s: the result stays, not \"not found\"", async (version, status) => {
    await submitted(version, status);
    expect(screen.queryByText("quiz.notFound")).toBeNull();
    expect(screen.getAllByText(/quiz\.retry/).length).toBeGreaterThan(0);
  });
  it("Try again: a network failure does not hide the exam, a refusal does", async () => {
    await submitted("v2", "FETCH_ERROR");
    fireEvent.click(screen.getByRole("button", { name: "quiz.retry" }));
    expect(screen.queryByText("quiz.notFound")).toBeNull();
    cleanup(); submitCalls.length = 0;
    await submitted("v2", 404);
    fireEvent.click(screen.getByRole("button", { name: "quiz.retry" }));
    expect(screen.getByText("quiz.notFound")).toBeTruthy();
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
    render(quiz());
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
    render(quiz()); start(); await settle();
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
    render(quiz()); start(); await settle(20_000);
    expect(failed()).not.toBeNull();
    await act(async () => { land({ data: { ...OPENED.data, questions: Q } }); });
    expect(screen.queryByRole("button", { name: /^A$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "quiz.startAgain" })).toBeEnabled();
  });
  it("refused: the server's reason, no questions", async () => {
    startResult = { error: { status: 403, data: { detail: "closed now", code: "closed" } } };
    render(quiz()); start(); await settle();
    expect(screen.getByText("closed now")).toBeInTheDocument();
    expect(failed()).toBeNull();
  });
});

/* The time is up and the submit fails: before, the page sent it again at once, about 8 times a second, with no end. */
describe("a failing auto submit is not repeated without a pause", { timeout: 20_000 }, () => {
  beforeEach(() => { localStorage.clear(); });   // no saved answers of an earlier test
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  async function timeUp(error: unknown) {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    failWith = error;
    timeLimit = 1; startResult = OPENED;
    render(quiz()); await startTimed(); answer();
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
    const keys = new Set(submitCalls.map((c) => (c as { sitting_key: string }).sitting_key));
    expect(keys.size).toBe(1);   // and the same name of the sitting
    expect([...keys][0]).toMatch(/^[0-9a-f]{32}$/);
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
  it("a recording sent before the end, whose upload finishes after it, joins the next try", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    failWith = { status: "FETCH_ERROR" };
    timeLimit = 1;
    rules = { questions: [{ id: 2, question_type: "SPEAKING", text: "Read", image: null, order: 1, max_selections: null, marks: "1.00",
      expected_time_seconds: null, choices: [], speaking: { minutes_used_up: false } }] };
    startResult = OPENED;
    render(quiz()); await startTimed();
    for (let i = 0; i < 61; i++) await pass(1000);
    fireEvent.click(screen.getByText("uploaded"));
    await pass(2100);
    expect((submitCalls.at(-1) as { answers: unknown }).answers).toEqual({ 2: { selected_choice_ids: [], text_answer: "", recording_id: 77 } });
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
    render(quiz()); await startTimed(); answer();
    await act(async () => { fireEvent.click(submitButton()); });
    expect(screen.getByText(/^bad/)).toBeInTheDocument();
    for (let i = 0; i < 61; i++) await pass(1000);
    expect(submitCalls).toHaveLength(2);
  });
});

/* The time ended, the answers did not get through, and the student reloads: a new start would be a new sitting. */
describe.each(["v1", "v2"] as const)("answers left behind by an earlier visit go out before a new start (%s)", (version) => {
  const LEFT = { duration_seconds: 60, answers: { 1: { selected_choice_ids: [12], text_answer: "" } }, started_at: "2026-12-24T09:00:00Z", sitting_key: "a".repeat(32) };
  const NAME = "examUnsent:1:3:10";
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const note = () => document.querySelector("[data-unsent]")?.getAttribute("data-unsent") ?? null;
  const startButton = () => screen.getByRole("button", { name: "quiz.start" });
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, "random").mockReturnValue(0); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("a time-up submit that did not get through is kept, and sent as it was after a reload", async () => {
    failWith = { status: "FETCH_ERROR" };
    timeLimit = 1;
    startResult = OPENED;
    const page = render(quiz(version));
    start(); await pass(0);
    answer();
    for (let i = 0; i < 61; i++) await pass(1000);
    expect(submitCalls.length).toBeGreaterThan(0);
    page.unmount();
    const first = submitCalls[0];
    submitCalls.length = 0;
    failWith = null;
    render(quiz(version)); await pass(0);
    expect(submitCalls).toEqual([first]);
    expect(startButton()).toBeDisabled();
    await act(async () => { releaseSubmit(); });
    expect(note()).toBe("sent");
    expect(localStorage.getItem(NAME)).toBeNull();
    expect(startButton()).toBeEnabled();
    await pass(120_000);
    expect(submitCalls).toHaveLength(1);
  });
  it("keeps trying with the same waits; send now does not wait; nothing starts meanwhile", async () => {
    localStorage.setItem(NAME, JSON.stringify(LEFT));
    failWith = { status: 503 };
    render(quiz(version)); await pass(0);
    expect(submitCalls).toHaveLength(1);
    expect(note()).toBe("retrying");
    fireEvent.click(startButton());
    expect(startCalls).toEqual([]);
    await pass(2100); expect(submitCalls).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "quiz.sendNow" })); await pass(0);
    expect(submitCalls).toHaveLength(3);
    expect(JSON.parse(localStorage.getItem(NAME)!)).toEqual(LEFT);
  });
  it("a refusal is final: the server's reason, and the exam can be started", async () => {
    localStorage.setItem(NAME, JSON.stringify(LEFT));
    failWith = { status: 403, data: { detail: "closed now", code: "closed" } };
    render(quiz(version)); await pass(0);
    expect(note()).toBe("refused");
    expect(screen.getByText("closed now")).toBeInTheDocument();
    expect(localStorage.getItem(NAME)).toBeNull();
    expect(startButton()).toBeEnabled();
    await pass(120_000); expect(submitCalls).toHaveLength(1);
  });
  const PASSING = [
    ["signed out", { status: 401 }], ["service paused", { status: 403, data: { detail: "paused", code: "service_suspended" } }],
    ["exams off, or hidden", { status: 404, data: { detail: "x" } }], ["access ended", { status: 403, data: { detail: "x", code: "access_expired" } }],
    ["a proxy", { status: 403, data: "<html>" }],
  ] as const;
  it.each(PASSING)("%s: kept, not asked again by itself, and it goes out on the next visit", async (_name, error) => {
    localStorage.setItem(NAME, JSON.stringify(LEFT));
    failWith = error;
    const page = render(quiz(version)); await pass(120_000);
    expect(submitCalls).toHaveLength(1);
    expect(note()).toBe("held");
    expect(JSON.parse(localStorage.getItem(NAME)!)).toEqual(LEFT);
    page.unmount();
    failWith = null;
    render(quiz(version)); await pass(0);
    expect(submitCalls).toHaveLength(2);
    await act(async () => { releaseSubmit(); });
    expect(localStorage.getItem(NAME)).toBeNull();
  });
  it("a recording the server cannot use does not take the written answers with it", async () => {
    const left = { ...LEFT, answers: { ...LEFT.answers, 2: { selected_choice_ids: [], text_answer: "", recording_id: 9 } } };
    localStorage.setItem(NAME, JSON.stringify(left));
    failWith = { status: 400, data: { answers: "bad", code: "bad_recording", question_id: "2" } };
    render(quiz(version)); await pass(0);
    expect(submitCalls).toHaveLength(2);
    expect(submitCalls[1]).toMatchObject({ answers: { ...LEFT.answers, 2: { selected_choice_ids: [], text_answer: "" } } });
    expect((submitCalls[1] as typeof left).answers[2]).not.toHaveProperty("recording_id");
  });
  it("two sittings wait: both go out, one after the other", async () => {
    const later = { ...LEFT, started_at: undefined, sitting_key: "f".repeat(32) };
    localStorage.setItem(NAME, JSON.stringify(LEFT));
    localStorage.setItem(`${NAME}:${later.sitting_key}`, JSON.stringify(later));
    render(quiz(version)); await pass(0);
    expect(submitCalls).toHaveLength(1);
    await act(async () => { releaseSubmit(); }); await pass(0);
    expect(submitCalls).toHaveLength(2);
    expect(submitCalls[1]).toMatchObject({ sitting_key: later.sitting_key });
    await act(async () => { releaseSubmit(); }); await pass(120_000);
    expect(submitCalls).toHaveLength(2);
    expect(note()).toBe("sent");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("examUnsent:"))).toEqual([]);
  });
  it.each(PASSING)("%s when the time ends: the exam stops asking and the answers stay", async (_name, error) => {
    failWith = error;
    timeLimit = 1;
    startResult = OPENED;
    render(quiz(version));
    start(); await pass(0);
    answer();
    for (let i = 0; i < 61; i++) await pass(1000);
    await pass(120_000);
    expect(submitCalls).toHaveLength(1);
    expect(localStorage.getItem(NAME)).not.toBeNull();
  });
  it("sends nothing of another student or another exam", async () => {
    localStorage.setItem("examUnsent:2:3:10", JSON.stringify(LEFT));
    localStorage.setItem("examUnsent:1:3:11", JSON.stringify(LEFT));
    render(quiz(version)); await pass(1000);
    expect(submitCalls).toEqual([]);
    expect(note()).toBeNull();
    expect(startButton()).toBeEnabled();
  });
});

describe.each(["v1", "v2"] as const)("English content on the Arabic exam page, %s", (version) => {
  it("the title, the question, its choices and a written answer each keep their own direction", () => {
    rules = { title: "Unit 1 exam (A)", questions: [
      { id: 1, question_type: "MCQ", text: "Where does he go?", image: null, order: 1, max_selections: null, marks: "1.00", expected_time_seconds: null,
        choices: [{ id: 11, text: "To school.", order: 1 }] },
      { id: 2, question_type: "SHORT_ANSWER", text: "Rewrite it.", image: null, order: 2, max_selections: null, marks: "1.00", expected_time_seconds: null, choices: [] }] };
    render(quiz(version));
    const own = (text: string) => screen.getAllByText(text).every((el) => el.getAttribute("dir") === "auto");   // breadcrumb too
    expect(own("Unit 1 exam (A)")).toBe(true);
    start();
    expect(own("Unit 1 exam (A)")).toBe(true);
    expect(own("Where does he go?")).toBe(true);
    expect(own("To school.")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /quiz\.next/ }));
    const box = screen.getByRole("textbox");
    expect(box.getAttribute("dir")).toBeNull();   // empty: the placeholder reads in the page's direction
    fireEvent.change(box, { target: { value: "He went home." } });
    expect(box.getAttribute("dir")).toBe("auto");
  });
});

/* A photo's link ends (15 minutes); one question a page, a long exam and the review can show it after that. */
describe.each(["v1", "v2"] as const)("question photo (%s)", (version) => {
  const question = (image: string) => ({ id: 1, question_type: "MCQ", text: "Q1", image, order: 1, max_selections: null, marks: "1.00",
    expected_time_seconds: null, choices: [{ id: 11, text: "A", order: 1 }, { id: 12, text: "B", order: 2 }] });
  const photo = () => screen.queryByRole("img", { name: "quiz.questionImage" }) as HTMLImageElement | null;
  const fail = () => act(async () => { fireEvent.error(photo()!); });
  const src = () => photo()!.getAttribute("src");
  const renewal = (image: string) => ({ unwrap: async () => ({ questions: [question(image)] }) });
  beforeEach(() => { refetchAssessment.mockReset(); });

  it("is named by the description staff wrote", () => {
    rules = { questions: [{ ...question("http://m.test/p"), image_alt: "A red bus" }] };
    render(quiz(version));
    start();
    expect(screen.getByRole("img", { name: "A red bus" })).toHaveAttribute("src", "http://m.test/p");
    expect(photo()).toBeNull();
  });

  it("a timed exam: the link of the sitting's start is renewed; the chosen answer stays and is sent", async () => {
    timeLimit = 60;
    startResult = { data: { started_at: "2026-12-24T10:00:00Z", deadline: null, time_limit: 60, questions: [question("http://m.test/p?old")] } };
    refetchAssessment.mockReturnValue(renewal("http://m.test/p?new"));
    render(quiz(version));
    await startTimed();
    answer();
    await fail();
    expect(src()).toBe("http://m.test/p?new");
    expect(refetchAssessment).toHaveBeenCalledTimes(1);
    fireEvent.click(submitButton());
    expect(submitCalls).toHaveLength(1);
    expect(submitCalls[0]).toMatchObject({ answers: { 1: { selected_choice_ids: [11] } } });
  });

  it("an untimed exam: a question switched off meanwhile moves nothing under the student; only links are new", async () => {
    const q = (id: number, image: string) => ({ ...question(image), id, order: id, text: `Q${id}`,
      choices: [{ id: id * 10 + 1, text: `A${id}`, order: 1 }, { id: id * 10 + 2, text: `B${id}`, order: 2 }] });
    const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}$`) }));
    const next = () => fireEvent.click(screen.getByRole("button", { name: /quiz\.next/ }));
    rules = { questions: [1, 2, 3].map((id) => q(id, `http://m.test/${id}?old`)) };
    refetchAssessment.mockImplementation(() => ({ unwrap: async () => {
      // Q1 is switched off, the rest come back in another order, and a time limit was added
      rules = { questions: [3, 2].map((id) => q(id, `http://m.test/${id}?new`)), time_limit: 5 };
      return rules;
    } }));
    render(quiz(version));
    start();
    pick("A1");
    next();
    pick("B2");
    await fail();
    expect(screen.getByText("Q2")).toBeInTheDocument();
    expect(screen.queryByText("Q3")).toBeNull();
    expect(src()).toBe("http://m.test/2?new");
    expect(screen.queryByText("05:00")).toBeNull();
    next();
    expect(screen.getByText("Q3")).toBeInTheDocument();
    expect(src()).toBe("http://m.test/3?new"); // taken with the same answer: no second ask
    pick("A3");
    fireEvent.click(submitButton());
    expect(refetchAssessment).toHaveBeenCalledTimes(1);
    expect(submitCalls[0]).toMatchObject({ answers: {
      1: { selected_choice_ids: [11] }, 2: { selected_choice_ids: [22] }, 3: { selected_choice_ids: [31] } } });
  });

  it("a photo that still fails leaves a note and the question can be answered", async () => {
    rules = { questions: [question("http://m.test/p?old")] };
    refetchAssessment.mockReturnValue({ unwrap: () => Promise.reject(new Error("offline")) });
    render(quiz(version));
    start();
    await fail();
    expect(photo()).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent("quiz.photoFailed");
    answer();
    fireEvent.click(submitButton());
    expect(submitCalls[0]).toMatchObject({ answers: { 1: { selected_choice_ids: [11] } } });
  });

  it("the review of a timed exam shows the links the submit brought", async () => {
    timeLimit = 60;
    startResult = { data: { started_at: "2026-12-24T10:00:00Z", deadline: null, time_limit: 60, questions: [question("http://m.test/p?old")] } };
    submitExtra = { review: [{ question_id: 1, is_correct: true, marks: "1.00", marks_awarded: "1.00", selected_ids: [11], correct_choice_ids: [11], image: "http://m.test/p?review" }] };
    render(quiz(version));
    await startTimed();
    answer();
    fireEvent.click(submitButton());
    await act(async () => { releaseSubmit(); });
    expect(src()).toBe("http://m.test/p?review");
  });
});
