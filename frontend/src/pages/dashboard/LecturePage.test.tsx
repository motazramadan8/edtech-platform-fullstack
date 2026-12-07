import { cleanup, render, screen } from "@testing-library/react";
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
      video: { source: "EXTERNAL", provider: "OTHER", external_id: "", url: "data:," } },
  }),
  // signed-URL renewal (SEC-7): the page provides it to the player, which only uses it for uploads
  useLazyGetLecturePlaybackQuery: () => [vi.fn()],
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

beforeEach(() => { players.length = 0; interactive.length = 0; features = []; lengths.duration = 18; lengths.duration_seconds = null; });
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
