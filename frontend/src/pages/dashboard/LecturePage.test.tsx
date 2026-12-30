import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The lecture page's switch (ui_v2): the current page for v1 (and while the config loads), the redesign for v2.
   Both play only through ProtectedPlayer / InteractiveLecturePlayer with the student watermark; only the v2 page
   asks for the raised watermark layer (docs/design/redesign.md §4.1). Same feature checks in both. */

const players: Record<string, unknown>[] = [];
const interactive: Record<string, unknown>[] = [];
let features: string[] = [];
const lengths = { duration: 18 as number | null, duration_seconds: null as number | null };
// the course tree (v2 outline): undefined = an older API / not loaded, the page falls back to the unit list
let tree: unknown = undefined;
const treeCalls: unknown[] = [];
// the student's progress on the lecture (§24 mark lesson done); undefined = staff or an older API
let lectureProgress: unknown = undefined;

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: "3rdParty", init: () => {} } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/lib/watermark", () => ({ watermarkText: () => "Fixture Student · 01000000001" }));
vi.mock("@/lib/features", () => ({ useFeature: (key: string) => features.includes(key) }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: { id: 1, phone_number: "01000000001" } }) }));
vi.mock("@/components/video/ProtectedPlayer", () => ({
  ProtectedPlayer: (props: Record<string, unknown>) => { players.push(props); return <div data-testid="player" />; },
}));
vi.mock("@/components/interactive/InteractiveLecturePlayer", () => ({
  InteractiveLecturePlayer: (props: Record<string, unknown>) => { interactive.push(props); return <div data-testid="interactive" />; },
}));
vi.mock("@/services/coursesApi", () => ({
  useGetCourseQuery: () => ({ data: { id: 3, title: "Fixture Course", modules: [{ id: 31, title: "Fixture unit", lecture_count: 4 }] } }),
  useGetLectureQuery: () => ({
    isLoading: false, isError: false,
    data: { id: 7, title: "Fixture lecture", description: "Fixture description", ...lengths,
      video: { source: "EXTERNAL", provider: "OTHER", external_id: "", url: "data:," }, progress: lectureProgress },
  }),
  useSendWatchBeatMutation: () => [() => {}],
  useSetLectureDoneMutation: () => [vi.fn(), { isLoading: false, isError: false }],
  useGetCourseTreeQuery: (...a: unknown[]) => { treeCalls.push(a); return { data: tree }; },
  // signed-URL renewal (SEC-7): the page provides it to the player, which only uses it for uploads
  useLazyGetLecturePlaybackQuery: () => [vi.fn()],
  useLazyGetVStreamTicketQuery: () => [vi.fn()],
}));

const { default: LecturePage } = await import("./LecturePage");
const { UiVersionContext } = await import("@/lib/uiVersion");

function renderLecture(version: "loading" | "v1" | "v2") {
  return render(
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={["/courses/3/lectures/7"]}>
        <Routes><Route path="/courses/:courseId/lectures/:lectureId" element={<LecturePage />} /></Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>,
  );
}

beforeEach(() => { players.length = 0; interactive.length = 0; features = []; lengths.duration = 18; lengths.duration_seconds = null; tree = undefined; treeCalls.length = 0; lectureProgress = undefined; });
afterEach(cleanup);

describe("lecture page switch", () => {
  it.each(["v1", "loading"] as const)("%s: the current page, watermark layer not raised", (version) => {
    renderLecture(version);
    expect(players).not.toHaveLength(0);
    expect(players.at(-1)).toMatchObject({ watermark: "Fixture Student · 01000000001" });
    expect(players.at(-1)!.raisedWatermark).toBeUndefined();
    expect(screen.queryByText("lectureV2.about")).toBeNull();
  });

  it("v2: the redesigned page, the same ProtectedPlayer with the watermark raised inside it", () => {
    renderLecture("v2");
    expect(players.at(-1)).toMatchObject({ watermark: "Fixture Student · 01000000001", raisedWatermark: true });
    expect(screen.getByRole("heading", { level: 1, name: "Fixture lecture" })).toBeInTheDocument();
    expect(screen.getByText("lectureV2.about")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Fixture unit/ })).toHaveAttribute("href", "/courses/3/modules/31");
  });

  it.each([["lecture_chapters"], ["interactive_questions"]])("v2 with %s: the interactive player, in v2 mode", (key) => {
    features = [key];
    renderLecture("v2");
    expect(players).toHaveLength(0);
    expect(interactive.at(-1)).toMatchObject({
      watermark: "Fixture Student · 01000000001", v2: true,
      chaptersOn: key === "lecture_chapters", questionsOn: key === "interactive_questions",
    });
  });

  it("v1 with a feature on: the interactive player, not in v2 mode", () => {
    features = ["lecture_chapters"];
    renderLecture("v1");
    expect(interactive.at(-1)!.v2).toBeUndefined();
  });
});

describe("v2 lecture length (design audit finding #1)", () => {
  it("the real length in seconds, as the player shows it, not the typed minutes", () => {
    lengths.duration = 32;
    lengths.duration_seconds = 60;
    const { container } = renderLecture("v2");
    const el = container.querySelector('[data-duration="seconds"]') as HTMLElement;
    expect(el.querySelector('[dir="ltr"]')).toHaveTextContent(/^1:00$/);
    expect(container.querySelector('[data-duration="minutes"]')).toBeNull();
  });

  it("no known length: the typed minutes, as before", () => {
    const { container } = renderLecture("v2");
    expect(container.querySelector('[data-duration="minutes"]')).toHaveTextContent("lecture.minutes");
    expect(container.querySelector('[data-duration="seconds"]')).toBeNull();
  });
});

// ── v2 Course board layout (design fix plan PR 10) ─────────────────────────────────────────────────────────
let pid = 0;
const node = (kind: string, id: number, title: string, children: unknown[] = [], extra: Record<string, unknown> = {}) =>
  ({ placement_id: ++pid, kind, order: pid, item: { id, title, ...extra }, children });
const TREE = () => ({
  course_id: 3, has_access: true, opened_lecture_ids: [5, 7],
  items: [
    node("module", 31, "Fixture unit", [
      node("lecture", 5, "Lesson one", [], { duration_seconds: 720 }),
      node("lecture", 7, "Fixture lecture", [], { duration: 18 }),
      node("lecture", 8, "Lesson three"),
      node("document", 9, "Fixture sheet"),
      node("assessment", 11, "Unit exam", [], { question_count: 20 }),
    ]),
    node("module", 32, "Second unit", [node("lecture", 12, "Later lesson")]),
  ],
});

describe("v2 lecture page: Course board layout", () => {
  it("focus layout: no app nav, a bar with back, breadcrumb to the unit, course progress from opened lectures", () => {
    tree = TREE();
    const { container } = renderLecture("v2");
    expect(container.querySelector('[data-shell="focus"]')).not.toBeNull();
    const bar = container.querySelector("[data-focus-bar]") as HTMLElement;
    expect(bar.querySelector('a[href="/courses/3"]')).not.toBeNull();
    expect(bar.querySelector('a[href="/courses/3/modules/31"]')).toBeNull(); // the unit is the last crumb (no link)
    expect(bar).toHaveTextContent("Fixture unit");
    expect(container.querySelector("[data-course-progress]")).toHaveTextContent("50%"); // 2 of 4 lectures
    expect(container.querySelector("[data-unit-chip]")).toHaveTextContent("Fixture unit");
  });

  it("outline: the lecture's unit open with opened / current / not-yet marks, files and the exam with its questions", () => {
    tree = TREE();
    const { container } = renderLecture("v2");
    const rows = Array.from(container.querySelectorAll("[data-outline-row]"));
    expect(rows.map((r) => [r.getAttribute("data-outline-row"), r.getAttribute("data-state")])).toEqual([
      ["lecture", "opened"], ["lecture", "current"], ["lecture", "todo"], ["document", "todo"], ["assessment", "todo"],
    ]);
    expect(rows[1]).toHaveAttribute("aria-current", "page");
    expect(rows[0]).toHaveTextContent("lectureV2.minutes"); // 720 s
    expect(rows[4]).toHaveAttribute("href", "/courses/3/assessments/11");
    expect(rows[4]).toHaveTextContent("lectureV2.questions");
    // the other unit is folded; opening it shows its lessons
    const other = screen.getByRole("button", { name: /Second unit/ });
    expect(other).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(other);
    expect(container.querySelector('a[href="/courses/3/lectures/12"]')).not.toBeNull();
  });

  it("next item after the lecture, and tabs about / files", () => {
    tree = TREE();
    const { container } = renderLecture("v2");
    expect(container.querySelector("[data-next-up]")).toHaveAttribute("href", "/courses/3/lectures/8");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((x) => x.textContent)).toEqual(["lectureV2.about", "lectureV2.files"]);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Fixture description");
    fireEvent.click(tabs[1]);
    expect(screen.getByRole("tabpanel").querySelector("a")).toHaveAttribute("href", "/courses/3/documents/9");
  });

  it("the player block is untouched by the new layout (same ProtectedPlayer, raised watermark)", () => {
    tree = TREE();
    renderLecture("v2");
    expect(players.at(-1)).toMatchObject({ watermark: "Fixture Student · 01000000001", raisedWatermark: true });
  });

  it("v1 never asks for the tree", () => {
    renderLecture("v1");
    expect(treeCalls).toHaveLength(0);
  });
});


// ── v2 mark lesson done (§24) ─────────────────────────────────────────────────────────────────────────────
describe("v2 lecture page: mark lesson done", () => {
  const notDone = { watched_seconds: 0, watched_pct: 0, last_position_seconds: 0, completed: false, completed_at: null, completed_by: null, can_unmark: false };

  it("the button under the player for a student; the outline and the course progress count lessons done", () => {
    tree = { ...TREE(), completed_lecture_ids: [5] };
    lectureProgress = notDone;
    const { container } = renderLecture("v2");
    expect(container.querySelector("[data-mark-done]")).toHaveAttribute("data-mark-done", "todo");
    expect(screen.getByRole("button", { name: "lectureV2.markDone" })).toBeInTheDocument();
    expect(container.querySelector("[data-course-progress]")).toHaveTextContent("25%"); // 1 of 4 lectures done
    const rows = Array.from(container.querySelectorAll('[data-outline-row="lecture"]'));
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["done", "current", "todo"]);
    expect(screen.getByRole("button", { name: /Fixture unit/ })).toHaveTextContent("lectureV2.doneOf");
    expect(players.at(-1)).toMatchObject({ watermark: "Fixture Student · 01000000001", raisedWatermark: true });
  });

  it("an opened lecture not done keeps its own mark; an older tree (no completed list) keeps the opened marks", () => {
    tree = { ...TREE(), completed_lecture_ids: [] };
    const { container, unmount } = renderLecture("v2");
    expect(Array.from(container.querySelectorAll('[data-outline-row="lecture"]')).map((r) => r.getAttribute("data-state")))
      .toEqual(["opened", "current", "todo"]);
    expect(container.querySelector("[data-course-progress]")).toHaveTextContent("0%"); // opened is not done
    unmount();
    tree = TREE();
    const again = renderLecture("v2");
    expect(again.container.querySelector("[data-course-progress]")).toHaveTextContent("50%");
  });

  it("no progress in the answer (staff, older API): no button; v1 never shows it", () => {
    tree = TREE();
    const { container, unmount } = renderLecture("v2");
    expect(container.querySelector("[data-mark-done]")).toBeNull();
    unmount();
    lectureProgress = notDone;
    expect(renderLecture("v1").container.querySelector("[data-mark-done]")).toBeNull();
  });
});
