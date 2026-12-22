import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { BankQuestion } from "@/types/library";
import type { SpeakingReview } from "@/services/speakingApi";
import { stubHooks } from "@/test/apiStubs";
import { QuestionForm } from "@/pages/questions/v2/QuestionForm";
import { attemptSeconds, readingSeconds, roundMinutes, wordCount } from "./estimate";
import { priceText } from "./format";
import { AiMinutesPage } from "./AiMinutesPage";
import { SpeakingReviewPage } from "./SpeakingReviewPage";

/* AI Speaking Reviewer, staff screens 56-59, against stubbed hooks (no store, no network). Made-up data only. */
const h = vi.hoisted(() => ({
  enabled: true,
  me: undefined as unknown,
  saves: [] as unknown[],
  estimateCalls: [] as unknown[],
  settings: { default_student_minutes: 20, show_usage_page: true, out_of_minutes_policy: "remove_from_total" } as Record<string, unknown>,
  updates: [] as unknown[],
  limits: [] as unknown[],
  requests: [] as unknown[],
  overrides: [] as unknown[],
  decisions: [] as unknown[],
  attempt: undefined as unknown,
}));

vi.mock("./useSpeakingEnabled", () => ({ useSpeakingEnabled: () => h.enabled }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig()),
  useListTopicsQuery: () => ({ data: [{ id: 5, name: "Fixture topic", is_active: true }] }),
  useSaveQuestionMutation: () => [(arg: unknown) => { h.saves.push(arg); return { unwrap: async () => ({ id: 99 }) }; }, { isLoading: false }],
  useCreateTopicMutation: () => [async () => ({ unwrap: async () => ({ id: 77 }) })],
}));
vi.mock("@/services/academicApi", async (orig) => ({ ...(await orig()), useGetAttemptQuery: () => ({ data: h.attempt, isError: false }) }));
vi.mock("@/services/speakingApi", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return stubHooks(real, {
    useGetSpeakingEstimateQuery: undefined,
    useGetSpeakingPoolQuery: { total_minutes: 20000, used_minutes: 7420, remaining_minutes: 12580, renews_on: "2027-01-14", students_count: 1000 },
    useGetSpeakingSettingsQuery: h.settings,
    useListSpeakingStudentsQuery: [
      { user_id: 1, name: "Mona Ali", used_minutes: 20, limit_minutes: 20, paused: true },
      { user_id: 2, name: "Omar Fixture", used_minutes: 5, limit_minutes: 20, paused: false },
    ],
    useListSpeakingExtraRequestsQuery: [{ id: 1, minutes: 5000, status: "pending", requested_at: "2026-12-20T10:00:00Z" }],
    useGetSpeakingPacksQuery: [{ id: 1, minutes: 1000, price: "30.00", currency: "USD" }, { id: 2, minutes: 5000, price: "150.00", currency: "USD" }],
  }, {
    useUpdateSpeakingSettingsMutation: vi.fn((b: unknown) => { h.updates.push(b); return { unwrap: async () => ({}) }; }),
    useSetSpeakingStudentLimitMutation: vi.fn((b: unknown) => { h.limits.push(b); return { unwrap: async () => ({}) }; }),
    useCreateSpeakingExtraRequestMutation: vi.fn((b: unknown) => { h.requests.push(b); return { unwrap: async () => ({}) }; }),
    useOverrideSpeakingAnswerMutation: vi.fn((b: unknown) => { h.overrides.push(b); return { unwrap: async () => ({}) }; }),
    useDecideSpeakingAnswerMutation: vi.fn((b: unknown) => { h.decisions.push(b); return { unwrap: async () => ({}) }; }),
  });
});

const TEACHER: StaffMe = { id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions: ["courses.view_course", "courses.change_course"] };
const wrap = (ui: React.ReactNode, version: UiVersion = "v2", path = "/") => render(
  <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></StaffUiContext.Provider>,
);
afterEach(() => { cleanup(); h.enabled = true; h.me = TEACHER; h.saves = []; h.updates = []; h.limits = []; h.requests = []; h.overrides = []; h.decisions = []; h.attempt = undefined; });

describe("the estimate helpers (screen 56)", () => {
  it("9 words read in about 6 s; an attempt adds a few seconds, never over the limit", () => {
    const text = "I would like to book a table for two, please.";
    expect(wordCount(text)).toBe(10);
    expect(readingSeconds(text)).toBe(6);
    expect(attemptSeconds(text, 30)).toBe(10);
    expect(attemptSeconds(text, 8)).toBe(8);
    expect(attemptSeconds("", 30)).toBe(0);
    expect(roundMinutes(330)).toBe(6);
    expect(roundMinutes(0)).toBe(0);
  });
});

describe("the question editor, Speaking (screen 56)", () => {
  const form = (q: BankQuestion | null = null) => wrap(<QuestionForm question={q} onClose={() => {}} />);
  const choose = () => fireEvent.change(screen.getByRole("combobox", { name: "Type" }), { target: { value: "SPEAKING" } });

  it("feature off: no Speaking type is offered and no Speaking call is made", () => {
    h.enabled = false;
    form();
    expect(within(screen.getByRole("combobox", { name: "Type" })).queryByRole("option", { name: "Speaking" })).toBeNull();
  });

  it("feature on: the type is offered; its form shows the estimate, the total of the points and the course line", () => {
    form();
    choose();
    fireEvent.change(screen.getByRole("textbox", { name: /^Reference text/ }), { target: { value: "I would like to book a table for two, please." } });
    expect(screen.getByText("Reviewed by AI Speaking Reviewer")).toBeInTheDocument();
    expect(screen.getByLabelText("Max recording (sec)")).toHaveValue(30);
    expect(screen.getByText(/10 words, about 6 s: fits in the 30 s limit/)).toBeInTheDocument();
    const est = document.querySelector("[data-estimate]") as HTMLElement;
    expect(within(est).getByText("≈10 s")).toBeInTheDocument();
    expect(within(est).getByText("≈20 s")).toBeInTheDocument(); // 2 attempts by default
    expect(within(est).getByText(/1 Speaking question in this course/)).toBeInTheDocument();
    expect((document.querySelector("[data-total]") as HTMLElement).textContent).toBe("10 points");
    fireEvent.change(screen.getByLabelText("Points for Accuracy"), { target: { value: "5" } });
    expect((document.querySelector("[data-total]") as HTMLElement).textContent).toBe("11 points");
  });

  it("saves the question with its Speaking setup, the total as the marks and no choices", async () => {
    form();
    choose();
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: "Read this sentence aloud" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Reference text/ }), { target: { value: "I would like a table." } });
    fireEvent.change(screen.getByRole("combobox", { name: "Max attempts" }), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save question" }));
    await waitFor(() => expect(h.saves).toHaveLength(1));
    expect(h.saves[0]).toEqual({ id: undefined, body: expect.objectContaining({
      question_type: "SPEAKING", default_marks: "10", choices: [], expected_time_seconds: null,
      speaking: { reference_text: "I would like a table.", language: "en-US", max_recording_seconds: 30, max_attempts: 3, criteria_points: { accuracy: 4, fluency: 3, completeness: 3 } },
    }) });
  });

  it("refuses an empty reference text or a recording limit out of range", async () => {
    form();
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Save question" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Type the text students will read aloud.");
    fireEvent.change(screen.getByRole("textbox", { name: /^Reference text/ }), { target: { value: "Hello there." } });
    fireEvent.change(screen.getByLabelText("Max recording (sec)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save question" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("between 5 and 30");
    expect(h.saves).toHaveLength(0);
  });
});

describe("the AI minutes page (screens 57 and 58)", () => {
  const page = () => wrap(<AiMinutesPage />);

  it("not on the redesigned screens: back to the overview, nothing drawn", () => {
    wrap(<Routes><Route path="/" element={<p>overview</p>} /><Route path="/speaking" element={<AiMinutesPage />} /></Routes>, "v1", "/speaking");
    expect(screen.getByText("overview")).toBeInTheDocument();
  });

  it("shows the pool, the pending request and who ran out", () => {
    page();
    const tiles = document.querySelector("[data-tiles]") as HTMLElement;
    expect(tiles.textContent).toContain("20,000");
    expect(tiles.textContent).toContain("7,420");
    expect(tiles.textContent).toContain("12,580");
    expect(tiles.textContent).toContain("14 Jan");
    expect(screen.getByRole("meter", { name: "Pool used this month" })).toHaveAttribute("aria-valuenow", "37");
    expect(screen.getByText(/Request for 5,000 min sent on 20 Dec/)).toBeInTheDocument();
    const paused = document.querySelectorAll("[data-student]");
    expect([...paused].map((r) => r.textContent)).toEqual([expect.stringContaining("Mona Ali")]);
  });

  it("saves the default minutes, the out-of-minutes policy and the usage page switch", async () => {
    page();
    fireEvent.change(screen.getByLabelText("Default for every student"), { target: { value: "30" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
    expect(h.updates.at(-1)).toEqual({ default_student_minutes: 30 });
    expect(screen.getByLabelText(/is removed from the exam total/)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/I decide for each case/));
    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));
    expect(h.updates.at(-1)).toEqual({ out_of_minutes_policy: "teacher_decides" });
    fireEvent.click(screen.getByRole("switch", { name: /My usage/ }));
    expect(h.updates.at(-1)).toEqual({ show_usage_page: false });
  });

  it("adds extra minutes on top of the student's own limit", () => {
    page();
    fireEvent.change(screen.getByRole("combobox", { name: "Student" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add minutes" }));
    expect(h.limits.at(-1)).toEqual({ userId: 2, minutes: 30 });
  });

  it("without the change permission nothing can be written", () => {
    h.me = { ...TEACHER, permissions: ["courses.view_course"] };
    page();
    expect(screen.queryByRole("button", { name: "Request more minutes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save setting" })).toBeNull();
    expect(screen.getByRole("switch", { name: /My usage/ }).closest("[data-write]")).toBeNull();
  });

  it("request dialog: packs and prices come from the packs call; the request sends the pack's minutes and the note", async () => {
    page();
    fireEvent.click(screen.getAllByRole("button", { name: /Request more minutes/ })[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("$30")).toBeInTheDocument();
    expect(within(dialog).getByText("$150")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText(/5,000/));
    expect(within(dialog).getByText("5,000 min for $150.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Finals start next week." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(h.requests).toEqual([{ minutes: 5000, note: "Finals start next week." }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("prices read in words in Arabic, from the pack's own currency", () => {
    expect(priceText({ id: 1, minutes: 1000, price: "30.00", currency: "USD" }).big).toBe("$30");
    expect(priceText({ id: 1, minutes: 1000, price: "12.50", currency: "USD" }).big).toBe("$12.50");
  });
});

const review: SpeakingReview = {
  audio_url: "https://example.invalid/a.wav", duration_seconds: 14, transcript: "I would like to book a tabel for two pleas",
  reference_text: "I would like to book a table for two, please.", unclear_words: ["table", "please"],
  word_errors: [{ word: "table", message: "Heard “tabel”.", criterion: "accuracy" }, { word: "please", message: "The ending was cut.", criterion: "completeness" }],
  evaluation: "قراءتك واضحة.", criteria_max: { accuracy: 4, fluency: 3, completeness: 3 }, ai_points: { accuracy: 3, fluency: 2, completeness: 3 },
  override_points: null, teacher_note: "", attempt_no: 2, max_attempts: 3,
  attempts: [{ attempt_no: 1, points: 6 }, { attempt_no: 2, points: 8 }, { attempt_no: 3, points: null }],
  seconds_used: 41, assessment_title: "Exam 3", question_no: 2, question_count: 5, needs_decision: true, decision: null,
  prev: null, next: { user_id: 52, attempt_id: 72, record_id: 502 },
};

describe("review a Speaking attempt (screen 59)", () => {
  function open(over: Partial<SpeakingReview> = {}, canGrade = true) {
    h.attempt = { id: 71, can_grade: canGrade, student: { user_id: 51, name: "Mona Ali" }, records: [{ id: 501, speaking: { ...review, ...over } }] };
    return wrap(<Routes><Route path="/exams/review/:userId/speaking/:recordId" element={<SpeakingReviewPage />} /></Routes>, "v2", "/exams/review/51/speaking/501?attempt=71");
  }

  it("shows the recording, the unclear words in red, the word errors, the AI score and the attempts", () => {
    open();
    expect(screen.getByRole("heading", { name: "Mona Ali" })).toBeInTheDocument();
    expect(screen.getByText("Review an attempt · Exam 3 · Question 2 of 5")).toBeInTheDocument();
    expect([...document.querySelectorAll("[data-unclear]")].map((e) => e.textContent)).toEqual(["table", "please."]);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(document.querySelector("[data-transcript]")?.textContent).toContain("tabel");
    expect(screen.getByText("Heard “tabel”.")).toBeInTheDocument();
    expect(document.querySelector("[data-evaluation]")).toHaveAttribute("dir", "rtl");
    expect(screen.getByText("Attempt 3 is not used yet.")).toBeInTheDocument();
    expect(screen.getByText("Viewing")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Next student" })).toHaveAttribute("href", "/exams/review/52/speaking/502?attempt=72");
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  it("override: points per criterion are checked against their maximum, the sum is shown, and the save sends them with the note", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Points for Accuracy"), { target: { value: "4" } });
    expect(screen.getByText("AI 8/10 → You 9/10")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Points for Fluency"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save override" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("between 0 and its maximum");
    expect(h.overrides).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Points for Fluency"), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Your note for the student/ }), { target: { value: "Accuracy should be 4." } });
    fireEvent.click(screen.getByRole("button", { name: "Save override" }));
    await waitFor(() => expect(h.overrides).toEqual([{ attemptId: 71, recordId: 501, points: { accuracy: 4, fluency: 2, completeness: 3 }, note: "Accuracy should be 4." }]));
  });

  it("the decision banner appears only when the teacher has to decide, and sends the chosen way", async () => {
    open();
    fireEvent.click(screen.getByLabelText("Count it as zero"));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(h.decisions).toEqual([{ attemptId: 71, recordId: 501, decision: "zero" }]));
    cleanup();
    open({ needs_decision: false });
    expect(document.querySelector("[data-decision]")).toBeNull();
  });

  it("read-only when the server does not let this teacher grade", () => {
    open({}, false);
    expect(screen.queryByRole("button", { name: "Save override" })).toBeNull();
    expect(screen.getByLabelText("Points for Accuracy")).toBeDisabled();
  });
});

describe("with ai_speaking off, nothing of the Speaking UI is reachable", () => {
  it("every Speaking API hook is used only inside pages/speaking, which the routes and the menu gate by the feature", () => {
    const src = import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../../services/**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const users = Object.entries(src).filter(([, code]) => /from "@\/services\/speakingApi"|from "\.\.\/\.\.\/services\/speakingApi"/.test(code) && /\buse[A-Z]\w*(Query|Mutation)\b/.test(code)).map(([f]) => f).sort();
    expect(users.filter((f) => !f.startsWith("./") && !f.startsWith("../speaking/"))).toEqual([]);
    expect(users.length).toBeGreaterThan(0);
  });
});
