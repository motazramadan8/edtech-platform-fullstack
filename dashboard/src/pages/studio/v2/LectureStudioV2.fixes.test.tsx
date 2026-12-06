import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffUiContext } from "@/lib/uiVersion";
import LectureStudioPage from "../LectureStudioPage";
import { StudioPlayer } from "../StudioPlayer";
import { outlineTree } from "./layout";
import { saveState } from "./saveState";

/* The owner's fixes to the redesigned studio (staff_ui_v2): one set of player controls, a save status instead of
   the processing chips, accent question markers, questions nested under their chapter, the selected question's
   card over the video, and the shell around the studio (light side nav, brand font, no dark band). */
const h = vi.hoisted(() => ({
  features: [] as string[],
  seek: vi.fn(), play: vi.fn(), pause: vi.fn(),
  playerProps: [] as Record<string, unknown>[],
  onTime: null as null | ((t: { current: number; duration: number; playing: boolean }) => void),
  data: {} as Record<string, unknown>,
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), { useListQuestionsQuery: { count: 0, results: [] }, useListTopicsQuery: [] }));
vi.mock("@/services/studioApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.data));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="old-topbar">{title}</h1> }));
vi.mock("../StudioPlayer", async (orig) => ({
  ...(await orig()),
  StudioPlayer: (props: { onControl: (c: unknown) => void; onTime: typeof h.onTime; overlay?: ReactNode }) => {
    h.playerProps.push(props);
    h.onTime = props.onTime;
    props.onControl({ seek: h.seek, play: h.play, pause: h.pause });
    return <div data-testid="player">{props.overlay}</div>;
  },
}));

// the stylesheet as text, read from disk: Vitest serves every .css import (?raw included) as an empty module
let css = "";
beforeAll(async () => {
  const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync: (p: string, enc: string) => string };
  const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
  css = fs.readFileSync(`${cwd}/src/pages/studio/v2/studio-v2.css`, "utf8");
});

const choice = (id: number, text: string, is_correct: boolean, order: number) => ({ id, text, is_correct, order });
const cp = (id: number, at: number, text: string) => ({
  id, at_seconds: at, on_wrong: "retry" as const, is_active: true, past_end: false, feedback_correct: "", feedback_wrong: "", attempts: 0,
  question: { id: id * 10, question_type: "MCQ", text, max_selections: null, choices: [choice(id * 100 + 1, "Fixture right", true, 0), choice(id * 100 + 2, "Fixture wrong", false, 1)] },
});
const LECTURE = {
  id: 4, title: "Fixture lecture", description: "", video_provider: "", has_video: true, can_edit: true,
  preview: { kind: "url", src: "https://example.test/v.mp4" }, metadata_status: "READY", hls_status: "READY", duration_seconds: 600,
  renditions: [], video_source: "UPLOAD", out_of_range: { chapters: 0, checkpoints: 0 },
};
const ALL = ["lecture_studio", "lecture_chapters", "interactive_questions"];

beforeEach(() => {
  Object.assign(h.data, {
    useGetStudioLectureQuery: LECTURE,
    useGetStudioChaptersQuery: [{ title: "Fixture intro", start_seconds: 0 }, { title: "Fixture rule", start_seconds: 200 }],
    useGetStudioCheckpointsQuery: [cp(1, 30, "Fixture question one"), cp(2, 250, "Fixture question two")],
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); h.playerProps = []; h.onTime = null; });

function open(mutations: Record<string, unknown> = {}) {
  h.features = ALL;
  const store = configureStore({ reducer: { api: () => ({ mutations }) } });
  return render(
    <Provider store={store}>
      <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
        <MemoryRouter initialEntries={["/studio/lectures/4"]}>
          <Routes><Route path="/studio/lectures/:lectureId" element={<LectureStudioPage />} /></Routes>
        </MemoryRouter>
      </StaffUiContext.Provider>
    </Provider>,
  );
}
const outline = () => screen.getByRole("region", { name: "Lecture outline" });

describe("one set of player controls", () => {
  it("the v2 studio turns the player's own bar off and keeps its bar under the video", () => {
    open();
    expect(h.playerProps.every((p) => p.controls === false)).toBe(true);
    expect(screen.getAllByRole("button", { name: "Play" })).toHaveLength(1);
    expect(screen.getAllByRole("slider", { name: "Seek" })).toHaveLength(1);
  });

  it("the player keeps its bar by default (the current studio)", async () => {
    const { StudioPlayer: Real } = await vi.importActual<typeof import("../StudioPlayer")>("../StudioPlayer");
    expect(Real).not.toBe(StudioPlayer);
    // an HTML5 source shows the bar unless it is turned off
    const html = { preview: { kind: "url" as const, src: "" }, onTime: () => {}, onControl: () => {} };
    render(<Real {...html} />);
    expect(screen.getByRole("slider", { name: "Seek" })).toBeInTheDocument();
    cleanup();
    render(<Real {...html} controls={false} />);
    expect(screen.queryByRole("slider", { name: "Seek" })).toBeNull();
  });

  it("the seek bar under the video keeps the student-view guard", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Preview as student" }));
    fireEvent.change(screen.getByRole("slider", { name: "Seek" }), { target: { value: "400" } });
    expect(h.seek).toHaveBeenLastCalledWith(30);
  });
});

describe("header: save status, no processing chips, no publish", () => {
  it("reads the studio's own saves from the store", () => {
    expect(saveState({})).toBe("saved");
    expect(saveState({ a: { endpointName: "saveStudioChapters", status: "pending", startedTimeStamp: 2 } })).toBe("saving");
    expect(saveState({ a: { endpointName: "createStudioCheckpoint", status: "rejected", startedTimeStamp: 2 } })).toBe("failed");
    expect(saveState({
      a: { endpointName: "saveStudioChapters", status: "rejected", startedTimeStamp: 1 },
      b: { endpointName: "updateStudioCheckpoint", status: "fulfilled", startedTimeStamp: 2 },
    })).toBe("saved");
    // other screens' requests never show here
    expect(saveState({ a: { endpointName: "saveQuestion", status: "pending", startedTimeStamp: 1 } })).toBe("saved");
  });

  it("shows saved / saving and no longer the metadata or stream chips", () => {
    open();
    expect(screen.getByTestId("studio-v2-save-state")).toHaveTextContent("Saved");
    expect(screen.queryByText(/Metadata:/)).toBeNull();
    expect(screen.queryByText(/Stream:/)).toBeNull();
    expect(screen.queryByRole("button", { name: /publish/i })).toBeNull();
    cleanup();

    open({ x: { endpointName: "saveStudioChapters", status: "pending", startedTimeStamp: 1 } });
    expect(screen.getByTestId("studio-v2-save-state")).toHaveTextContent("Saving…");
  });
});

describe("timeline question markers", () => {
  it("filled accent diamonds; the selected one is larger with a ring", () => {
    open();
    const one = screen.getByRole("button", { name: "Question at 0:30" });
    const two = screen.getByRole("button", { name: "Question at 4:10" });
    for (const d of [one, two]) expect(d.className).toMatch(/\bbg-ui-accent\b/);
    fireEvent.click(two);
    expect(two).toHaveAttribute("data-selected", "true");
    expect(two.className).toMatch(/\bsize-5\b/);
    expect(two.className).toMatch(/\boutline-3\b/);
    expect(one.className).toMatch(/\bsize-4\b/);
    // chapters are bars on their own track, never diamonds
    expect(within(screen.getByTestId("studio-v2-chapter-track")).queryAllByRole("button")).toHaveLength(0);
  });

  it("the timeline cannot overflow its card at 1x", () => {
    open();
    expect(screen.getByTestId("studio-v2-timeline-scroll").className).toMatch(/\boverflow-y-hidden\b/);
  });
});

describe("outline: questions under their chapter", () => {
  it("groups each question in the chapter it falls in", () => {
    const tree = outlineTree([{ title: "B", start_seconds: 200 }, { title: "A", start_seconds: 10 }], [cp(1, 5, "q0"), cp(2, 250, "q2"), cp(3, 30, "q1")]);
    expect(tree.loose.map((q) => q.id)).toEqual([1]);
    expect(tree.groups.map((g) => [g.chapter.title, g.questions.map((q) => q.id)])).toEqual([["A", [3]], ["B", [2]]]);
  });

  it("draws them nested", () => {
    open();
    const intro = within(outline()).getByRole("list", { name: "Fixture intro" });
    expect(within(intro).getByText("Fixture question one")).toBeInTheDocument();
    expect(within(within(outline()).getByRole("list", { name: "Fixture rule" })).getByText("Fixture question two")).toBeInTheDocument();
  });
});

describe("the selected question's card over the video", () => {
  it("shows at its time while editing, never in student view", () => {
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(screen.queryByTestId("studio-v2-question-card")).toBeNull();
    act(() => h.onTime?.({ current: 30, duration: 600, playing: false }));
    const card = screen.getByTestId("studio-v2-question-card");
    expect(card).toHaveTextContent("Fixture question one");
    expect(card.parentElement).toHaveClass("pointer-events-none");
    act(() => h.onTime?.({ current: 45, duration: 600, playing: true }));
    expect(screen.queryByTestId("studio-v2-question-card")).toBeNull();

    act(() => h.onTime?.({ current: 30, duration: 600, playing: false }));
    fireEvent.click(screen.getByRole("button", { name: "Preview as student" }));
    expect(screen.queryByTestId("studio-v2-question-card")).toBeNull();
  });
});

describe("the shell around the v2 studio", () => {
  it("every shell rule applies only while a v2 studio surface is on the page", () => {
    const shell = css.slice(css.indexOf("*/", css.indexOf("The app shell around the redesigned studio")) + 2);
    const selectors = [...shell.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(5);
    for (const s of selectors) for (const part of s.split(",")) expect(part.trim()).toMatch(/^\.h-screen:has\(> main \.studio-v2(\[data-staff-theme="(light|dark)"\])?\)/);
  });

  it("light side nav in light mode only, platform font for the brand name, page colour behind the surface", () => {
    expect(css).toMatch(/\.studio-v2\[data-staff-theme="light"\]\) > aside \{[^}]*background: var\(--sv2-side\) !important/);
    expect(css).not.toMatch(/data-staff-theme="dark"\]\) > aside/);
    expect(css).toMatch(/> aside > div:first-child[^{]*\{\s*font-family: "Alexandria"/);
    expect(css).toMatch(/data-staff-theme="light"\]\) \{ background: var\(--sv2-page-light\) !important; \}/);
    expect(css).toMatch(/data-staff-theme="dark"\]\) \{ background: var\(--sv2-page-dark\) !important; \}/);
  });

  it("the surface carries the class and theme the shell rules look for", () => {
    const { container } = open();
    expect(container.querySelector(".studio-v2")).toHaveAttribute("data-staff-theme", "light");
  });
});
