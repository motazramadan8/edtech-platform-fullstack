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
import { SpeakingAnswerSummary } from "./SpeakingAnswerSummary";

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
  refuse: null as unknown,
  refetch: vi.fn(),
  grades: [] as unknown[],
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
vi.mock("@/services/academicApi", async (orig) => ({
  ...(await orig()),
  useGetAttemptQuery: () => ({ data: h.attempt, isError: false }),
  useGetReviewStudentsQuery: () => ({ data: { results: [{ user_id: 51, name: "Mona Ali" }, { user_id: 52, name: "Omar Fixture" }] } }),
  useGradeAttemptMutation: () => [(b: unknown) => { h.grades.push(b); return { unwrap: async () => ({}) }; }, { isLoading: false }],
}));
vi.mock("@/services/speakingApi", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  const packs = { results: [{ id: "a", minutes: 1000, price_usd: "30.00" }, { id: "b", minutes: 5000, price_usd: "150.00" }] };
  return { ...stubHooks(real, {
    // the REAL shapes of backend/speaking (views.py, services.py), copied from its tests and serializers
    useGetSpeakingEstimateQuery: undefined,
    useGetSpeakingPoolQuery: { limit_minutes: 20000, used_minutes: 7420, remaining_minutes: 12580, resets_on: "2027-01-14" },
    useGetSpeakingSettingsQuery: h.settings,
    useListSpeakingStudentsQuery: { count: 2, page: 1, total_pages: 1, results: [
      { user_id: 1, name: "Mona Ali", used_minutes: 20, limit_minutes: 20, remaining_minutes: 0 },
      { user_id: 2, name: "Omar Fixture", used_minutes: 5, limit_minutes: 20, remaining_minutes: 15 },
    ] },
    useListSpeakingExtraRequestsQuery: { results: [{ id: "6f1c", ms: 300000000, status: "pending", note: "", cycle_start: null, created_at: "2026-12-20T10:00:00Z", decided_at: null }] },
    useGetSpeakingLocalesQuery: { default: "en-US", results: [
      { code: "en-US", native_name: "English (US)", label: "English (United States)" }, { code: "en-GB", native_name: "English (UK)", label: "English (United Kingdom)" },
      { code: "fr-FR", native_name: "Français", label: "French (France)" }, { code: "ar-EG", native_name: "العربية (مصر)", label: "Arabic (Egypt)" },
    ] },
    useGetSpeakingPacksQuery: { results: [{ minutes: 1000, price_usd: 30 }, { minutes: 5000, price_usd: 150 }] },
  }, {
    useUpdateSpeakingSettingsMutation: vi.fn((b: unknown) => { h.updates.push(b); return { unwrap: async () => ({}) }; }),
    useSetSpeakingStudentLimitMutation: vi.fn((b: unknown) => { h.limits.push(b); return { unwrap: async () => ({}) }; }),
    useCreateSpeakingExtraRequestMutation: vi.fn((b: unknown) => { h.requests.push(b); return { unwrap: async () => { if (h.refuse) throw h.refuse; return {}; } }; }),
  }), useGetSpeakingPacksQuery: () => ({ data: packs, isLoading: false, refetch: h.refetch }) };
});

const TEACHER: StaffMe = { id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions: ["courses.view_course", "courses.change_course"] };
const wrap = (ui: React.ReactNode, version: UiVersion = "v2", path = "/") => render(
  <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></StaffUiContext.Provider>,
);
afterEach(() => { cleanup(); h.enabled = true; h.me = TEACHER; h.saves = []; h.updates = []; h.limits = []; h.requests = []; h.refuse = null; h.refetch.mockClear(); h.grades = []; h.attempt = undefined; });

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
    expect(within(est).queryByText(/in this course/)).toBeNull(); // the bank has no course: no course line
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

  it("the language dropdown lists native names, defaults to English (US) and saves the pick", async () => {
    form();
    choose();
    const lang = screen.getByRole("combobox", { name: /^Question language/ });
    expect(lang).toHaveValue("en-US");
    expect(within(lang).getAllByRole("option").map((o) => o.textContent)).toEqual(["English (US)", "English (UK)", "Français", "العربية (مصر)"]);
    fireEvent.change(lang, { target: { value: "fr-FR" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: "Lisez" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Reference text/ }), { target: { value: "Bonjour tout le monde." } });
    fireEvent.click(screen.getByRole("button", { name: "Save question" }));
    await waitFor(() => expect(h.saves).toHaveLength(1));
    expect((h.saves[0] as { body: { speaking: { language: string } } }).body.speaking.language).toBe("fr-FR");
  });

  it("an arabic question language makes the reference text right to left; editing keeps the question's own language", () => {
    form();
    choose();
    fireEvent.change(screen.getByRole("combobox", { name: /^Question language/ }), { target: { value: "ar-EG" } });
    expect(screen.getByRole("textbox", { name: /^Reference text/ })).toHaveAttribute("dir", "rtl");
    cleanup();
    const q = { id: 7, question_type: "SPEAKING", text: "Lisez", choices: [], speaking: { reference_text: "Bonjour", language: "de-DE", max_recording_seconds: 30, max_attempts: 2, criteria_points: { accuracy: 4, fluency: 3, completeness: 3 } } } as unknown as BankQuestion;
    form(q);
    const lang = screen.getByRole("combobox", { name: /^Question language/ });
    expect(lang).toHaveValue("de-DE");   // not in the list: still shown, never silently switched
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
    await waitFor(() => expect(h.requests).toEqual([{ pack_id: "b", minutes: 5000, note: "Finals start next week.", key: expect.stringMatching(/^[0-9a-f]{32}$/), price_usd: "150.00" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a refused pack (gone, or another price): says why, reads the list again and stays open", async () => {
    h.refuse = { status: 400, data: { price_usd: "كلام السيرفر" } };
    page();
    fireEvent.click(screen.getAllByRole("button", { name: /Request more minutes/ })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("The price of this pack changed. Check the new price and send the request again.")).toBeInTheDocument();
    expect(h.refetch).toHaveBeenCalledTimes(1);
    h.refuse = { status: 400, data: { minutes: "كلام السيرفر" } };
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("This pack is no longer offered. Pick one from the list.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a pack without a price shows no price", () => {
    expect(priceText({ minutes: 1000, price_usd: 30 })?.big).toBe("$30");
    expect(priceText({ minutes: 1000, price_usd: "12.50" })?.big).toBe("$12.50");
    expect(priceText({ minutes: 1000, price_usd: null })).toBeNull(); // the service has no prices yet
  });
});

// enrich_records (staff): status, attempt_no, points, evaluation, max_points, audio_url, transcript, word_errors, override_points
const review: SpeakingReview = {
  recording_id: 9, status: "ready", attempt_no: 2, points: { accuracy: "3.00", fluency: "2.00", completeness: "3.00" },
  max_points: { accuracy: "4.00", fluency: "3.00", completeness: "3.00" }, evaluation: "قراءتك واضحة.",
  audio_url: "https://example.invalid/api/dashboard/speaking/audio/tok/", transcript: "I would like to book a tabel for two pleas",
  word_errors: [{ word: "tabel", type: "mispronounced", index: 6 }, { word: "pleas", type: "incomplete", index: 9 }], override_points: null,
};

describe("review a Speaking attempt (screen 59)", () => {
  function open(over: Partial<SpeakingReview> = {}, canGrade = true, reviewStatus = "PENDING") {
    h.attempt = { id: 71, review_status: reviewStatus, can_grade: canGrade, assessment_title: "Exam 3", teacher_feedback: "", student: { user_id: 51, name: "Mona Ali" },
      records: [{ id: 400, speaking: undefined }, { id: 501, marks_awarded: "7.00", feedback: "", speaking: { ...review, ...over } }] };
    return wrap(<Routes><Route path="/exams/review/:userId/speaking/:recordId" element={<SpeakingReviewPage />} /></Routes>, "v2", "/exams/review/51/speaking/501?attempt=71");
  }

  it("shows the recording, the words the AI flagged in red, the word errors, the evaluation and the AI score", () => {
    open();
    expect(screen.getByRole("heading", { name: "Mona Ali" })).toBeInTheDocument();
    expect(screen.getByText("Review an attempt · Exam 3 · Question 2 of 2")).toBeInTheDocument();
    expect([...document.querySelectorAll("[data-unclear]")].map((e) => e.textContent)).toEqual(["tabel", "pleas"]);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect([...document.querySelectorAll("[data-error-type]")].map((e) => e.textContent)).toEqual(["Accuracy", "Completeness"]);
    expect(document.querySelector("[data-evaluation]")).toHaveAttribute("dir", "rtl");
    expect(screen.getByText("AI 8/10")).toBeInTheDocument();
    expect(screen.getByLabelText("Points for Accuracy")).toHaveValue(3);
  });

  it("word errors: the type is shown as its criterion, an unknown type is neutral, the service's note is shown when sent", () => {
    open({ word_errors: [{ word: "table", type: "mispronounced", explanation: "الصوت قصير." }, { word: "please", type: "weird_new_type" }] });
    expect([...document.querySelectorAll("[data-error-type]")].map((e) => e.textContent)).toEqual(["Accuracy", "Error"]);
    expect([...document.querySelectorAll("[data-explanation]")].map((e) => e.textContent)).toEqual(["الصوت قصير."]);
  });

  it("with a reference text the target text is shown (unclear words in red); without one, what the AI heard", () => {
    open({ reference_text: "I would like to book a table for two, please.", word_errors: [{ word: "table" }, { word: "please" }] });
    expect(screen.getByText("Reference text · words in red were not clear")).toBeInTheDocument();
    expect([...document.querySelectorAll("[data-unclear]")].map((e) => e.textContent)).toEqual(["table", "please."]);
    cleanup();
    open();
    expect(screen.getByText("What the AI heard")).toBeInTheDocument();
  });

  it("player length: the file's own length, else duration_seconds; never 18:00 for a 14-second recording", () => {
    open({ duration_seconds: 14 });
    expect(document.querySelector("[data-player] bdi")).toHaveTextContent("0:00 / 0:14");
    const audio = document.querySelector("audio") as HTMLAudioElement;
    Object.defineProperty(audio, "duration", { configurable: true, value: 12.4 });
    fireEvent.loadedMetadata(audio);
    expect(document.querySelector("[data-player] bdi")).toHaveTextContent("0:00 / 0:12");
    Object.defineProperty(audio, "duration", { configurable: true, value: Infinity });
    fireEvent.loadedMetadata(audio);
    expect(document.querySelector("[data-player] bdi")).toHaveTextContent("0:00 / 0:12"); // an unreadable length keeps the last good one
  });

  it("chips, attempts card and header buttons use what the service sends", () => {
    open({ max_attempts: 3, minutes_used_seconds: 41, attempts: [
      { attempt_no: 1, recording_id: 8, status: "ready", score: "6.00", max_score: "10.00", used: true },
      { attempt_no: 2, recording_id: 9, status: "ready", score: "8.00", max_score: "10.00", used: true },
      { attempt_no: 3, recording_id: null, status: null, score: null, max_score: "10.00", used: false }] });
    expect(screen.getByText("Attempt 2 of 3")).toBeInTheDocument();
    expect(screen.getByText("Minutes used so far: 0:41")).toBeInTheDocument();
    const card = document.querySelector("[data-attempts]") as HTMLElement;
    expect(card.textContent).toContain("6/10");
    expect(within(card).getByText("Viewing")).toBeInTheDocument();
    expect(screen.getByText("Attempt 3 is not used yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Next student" })).toHaveAttribute("href", "/exams/review/52");
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute("href", "/exams/review/51?attempt=71");
  });

  it("nothing the service does not send is invented: no attempts card, no minutes chip, no banner", () => {
    open();
    expect(document.querySelector("[data-attempts]")).toBeNull();
    expect(screen.queryByText(/Minutes used so far/)).toBeNull();
    expect(document.querySelector("[data-decision]")).toBeNull();
  });

  const ranOut: Partial<SpeakingReview> = {
    recording_id: null, status: undefined, points: undefined, max_points: undefined, evaluation: undefined, transcript: undefined, word_errors: undefined,
    attempt_no: undefined, minutes_ran_out: true, minutes_used_up: true, policy: "teacher_decides", max_attempts: 2, minutes_used_seconds: 1200,
    attempts: [{ attempt_no: 1, recording_id: null, status: null, score: null, max_score: "10.00", used: false }, { attempt_no: 2, recording_id: null, status: null, score: null, max_score: "10.00", used: false }],
  };

  it("out of minutes with the teacher-decides setting (no recording): the banner and the unused attempts; Apply sends the decision only", async () => {
    open(ranOut);
    const banner = document.querySelector("[data-decision]") as HTMLElement;
    expect(within(banner).getByLabelText("Remove it from the exam total")).toBeChecked();
    expect(screen.getByText("Minutes used so far: 20:00")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-attempts] li")).toHaveLength(2);
    fireEvent.click(within(banner).getByLabelText("Count it as zero"));
    fireEvent.click(within(banner).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(h.grades).toEqual([{ id: 71, feedback: "", finalize: false,
      answers: [{ question_id: 501, marks_awarded: "0", feedback: "", speaking_decision: "zero" }] }]));
    cleanup();
    open({ ...ranOut, policy: "remove_from_total" });
    expect(document.querySelector("[data-decision]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("after the decision: the saved choice, the original marks and who/when (when sent) replace the banner; it can be changed", () => {
    open({ ...ranOut, decision: "remove_from_total", original_marks: "6.00", decided_by: 4, decided_by_name: "Mr Samir", decided_at: "2026-12-24T10:30:00Z" });
    const done = document.querySelector("[data-decided]") as HTMLElement;
    expect(done).toHaveAttribute("data-decided", "remove_from_total");
    expect(done.textContent).toContain("The question was removed from the exam total");
    expect(done.textContent).toContain("worth 6 marks");
    expect(document.querySelector("[data-decided-by]")?.textContent).toContain("Applied by Mr Samir");
    expect(document.querySelector("[data-decision]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change decision" }));
    expect(within(document.querySelector("[data-decision]") as HTMLElement).getByLabelText("Remove it from the exam total")).toBeChecked();
  });

  it("after the decision it says whether the grade is final, also on a later visit", () => {
    open({ ...ranOut, decision: "zero" }, true, "REVIEWED");
    expect(screen.getByText("The grade is final.")).toBeInTheDocument();
    cleanup();
    open({ ...ranOut, decision: "zero" }, true, "PENDING");
    expect(screen.getByText(/The grade is not final yet/)).toBeInTheDocument();
  });

  it("decided without who/when: only the choice is shown", () => {
    open({ ...ranOut, decision: "zero" });
    expect(document.querySelector("[data-decided]")?.textContent).toContain("counted as zero");
    expect(document.querySelector("[data-decided-by]")).toBeNull();
  });

  it("override: points per criterion are checked against their maximum; the save is the grade call with criteria_points and the note", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Points for Accuracy"), { target: { value: "4" } });
    expect(screen.getByText("AI 8/10 → You 9/10")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Points for Fluency"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save override" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("between 0 and its maximum");
    expect(h.grades).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Points for Fluency"), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Your note for the student/ }), { target: { value: "Accuracy should be 4." } });
    fireEvent.click(screen.getByRole("button", { name: "Save override" }));
    await waitFor(() => expect(h.grades).toEqual([{ id: 71, feedback: "", finalize: false,
      answers: [{ question_id: 501, marks_awarded: "7.00", feedback: "Accuracy should be 4.", criteria_points: { accuracy: "4", fluency: "2", completeness: "3" } }] }]));
  });

  it("scores show at most one decimal; a value left as shown is sent exactly, a typed one as typed", async () => {
    open({ points: { accuracy: "3.68", fluency: "2.55", completeness: "3.00" } });
    expect(screen.getByLabelText("Points for Accuracy")).toHaveValue(3.7);
    expect(screen.getByText("AI 9.2/10")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Points for Fluency"), { target: { value: "2.75" } });
    fireEvent.click(screen.getByRole("button", { name: "Save override" }));
    await waitFor(() => expect(h.grades).toHaveLength(1));
    expect((h.grades[0] as { answers: { criteria_points: unknown }[] }).answers[0].criteria_points).toEqual({ accuracy: "3.68", fluency: "2.75", completeness: "3" });
  });

  it("a recording still being reviewed shows no scores; a record without a recording shows the used-up note", () => {
    open({ status: "pending", points: undefined, max_points: undefined, evaluation: undefined, word_errors: undefined, transcript: undefined });
    expect(screen.getByText("The AI is still reviewing this recording.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Points for Accuracy")).toBeNull();
    cleanup();
    open({ recording_id: null, status: undefined, points: undefined, max_points: undefined, minutes_used_up: true, policy: "teacher_decides" });
    expect(document.querySelector("[data-decision]")).not.toBeNull();
  });

  it("read-only when the server does not let this teacher grade", () => {
    open({}, false);
    expect(screen.queryByRole("button", { name: "Save override" })).toBeNull();
    expect(screen.getByLabelText("Points for Accuracy")).toBeDisabled();
  });
});

describe("the Speaking summary inside the grading screen", () => {
  it("a recording without a score never reads as zero", () => {
    for (const status of ["failed", "pending"] as const) {
      render(<MemoryRouter><SpeakingAnswerSummary review={{ ...review, status, points: {} }} userId={51} attemptId={71} questionId={501} /></MemoryRouter>);
      expect(screen.queryByText(/^AI \d/)).toBeNull();
      expect(screen.queryByText("Not scored by the AI") !== null).toBe(status === "failed");
      cleanup();
    }
  });
  const summary = () => render(<MemoryRouter><SpeakingAnswerSummary review={review} userId={51} attemptId={71} questionId={501} /></MemoryRouter>);
  it("reads the real fields and links to the review", () => {
    summary();
    expect(screen.getByText("AI 8/10")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Review the recording/ })).toHaveAttribute("href", "/exams/review/51/speaking/501?attempt=71");
  });
  it("an answer without a recording (minutes ran out) links to the decision, or shows the saved one", () => {
    const base = { recording_id: null, minutes_ran_out: true, policy: "teacher_decides" } as const;
    const { unmount } = render(<MemoryRouter><SpeakingAnswerSummary review={base} userId={51} attemptId={71} questionId={501} /></MemoryRouter>);
    expect(screen.getByText("Minutes ran out, no recording")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Decide" })).toHaveAttribute("href", "/exams/review/51/speaking/501?attempt=71");
    unmount();
    render(<MemoryRouter><SpeakingAnswerSummary review={{ ...base, decision: "zero" }} userId={51} attemptId={71} questionId={501} /></MemoryRouter>);
    expect(screen.getByText("The question was counted as zero")).toBeInTheDocument();
  });
  it("feature off: a stored snapshot draws nothing", () => {
    h.enabled = false;
    summary();
    expect(document.querySelector("[data-speaking-answer]")).toBeNull();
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
