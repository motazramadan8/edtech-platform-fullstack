import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import LectureStudioPage from "../LectureStudioPage";
import oldPage from "../LectureStudioPage.tsx?raw";
import newPage from "./LectureStudioV2.tsx?raw";

/* The redesigned Lecture Studio (staff_ui_v2, docs/design/redesign.md §3.2): chosen by the switch only, it draws
   the same studio (same hooks, same mutations, same feature gates, same student-view seek guard). */
const h = vi.hoisted(() => ({
  features: [] as string[],
  me: undefined as unknown,
  seek: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  deleteCheckpoint: vi.fn(),
  saveChapters: vi.fn(),
  createLecture: vi.fn(),
  getTicket: vi.fn(),
  data: {} as Record<string, unknown>,
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), { useListQuestionsQuery: { count: 0, results: [] }, useListTopicsQuery: [] }));
vi.mock("@/services/studioApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.data, {
  useDeleteStudioCheckpointMutation: h.deleteCheckpoint, useSaveStudioChaptersMutation: h.saveChapters,
  useCreateStudioLectureMutation: h.createLecture, useGetUploadTicketMutation: h.getTicket,
}));
vi.mock("@/services/coursesApi", async (orig) => ({ ...(await orig()), useGetCourseQuery: (id: number) => ({ data: { id, title: "Fixture course" } }) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="old-topbar">{title}</h1> }));
// the real player needs a media stack jsdom lacks; this one hands the page the same control surface
vi.mock("../StudioPlayer", () => ({
  StudioPlayer: ({ onControl, overlay }: { onControl: (c: unknown) => void; overlay?: ReactNode }) => {
    onControl({ seek: h.seek, play: h.play, pause: h.pause });
    return <div data-testid="player">{overlay}</div>;
  },
}));

const cp = (id: number, at: number, text: string, extra = {}) => ({
  id, at_seconds: at, on_wrong: "retry", is_active: true, past_end: false, feedback_correct: "", feedback_wrong: "", attempts: 0,
  question: { id: id * 10, question_type: "MCQ", text, max_selections: null, choices: [
    { id: id * 100 + 1, text: "Fixture right", order: 0, is_correct: true }, { id: id * 100 + 2, text: "Fixture wrong", order: 1, is_correct: false },
  ] }, ...extra,
});
const LECTURE = {
  id: 4, title: "Fixture lecture", description: "", video_provider: "", has_video: true, can_edit: true,
  preview: { kind: "url", src: "https://example.test/v.mp4" }, metadata_status: "READY", hls_status: "READY", duration_seconds: 600,
  renditions: [], video_source: "UPLOAD", out_of_range: { chapters: 0, checkpoints: 0 },
};
const ALL = ["lecture_studio", "lecture_chapters", "interactive_questions"];
const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

beforeEach(() => {
  h.me = staff(["courses.view_lecture", "courses.change_lecture", "courses.view_question"]);
  // the stubs hold this object: refill it, never replace it
  Object.assign(h.data, {
    useGetStudioLectureQuery: LECTURE,
    useGetStudioChaptersQuery: [{ title: "Fixture intro", start_seconds: 0 }, { title: "Fixture rule", start_seconds: 200 }],
    useGetStudioCheckpointsQuery: [cp(1, 30, "Fixture question one"), cp(2, 90, "Fixture question two")],
  });
  h.deleteCheckpoint.mockImplementation(() => ({ unwrap: async () => ({}) }));
  h.saveChapters.mockImplementation(() => ({ unwrap: async () => [] }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); h.features = []; });

function open(version: UiVersion, features = ALL, path = "/studio/lectures/4") {
  h.features = features;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/studio/lectures/:lectureId" element={<LectureStudioPage />} /></Routes>
      </MemoryRouter>
    </StaffUiContext.Provider>,
  );
}
const outline = () => screen.getByRole("region", { name: "Lecture outline" });
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });

describe("VStream shows its own controls only", () => {
  const bar = () => screen.queryByRole("button", { name: "Play" });

  it("draws no bar under a VStream preview, and keeps the timeline", () => {
    h.data.useGetStudioLectureQuery = { ...LECTURE, video_source: "VSTREAM", preview: { kind: "vstream", src: "v1" } };
    open("v2");
    expect(bar()).toBeNull();
    expect(screen.queryByRole("button", { name: /forward/i })).toBeNull();
    expect(screen.getByTestId("studio-v2-question-track")).toBeInTheDocument();
    h.seek.mockClear();
    for (const id of ["studio-v2-ruler", "studio-v2-chapter-track", "studio-v2-question-track"]) fireEvent.click(screen.getByTestId(id));
    expect(h.seek).not.toHaveBeenCalled();   // markers only: their bar is the one scrubber
  });

  it("keeps the bar under an uploaded or linked video", () => {
    open("v2");
    expect(bar()).toBeInTheDocument();
    h.seek.mockClear();
    fireEvent.click(screen.getByTestId("studio-v2-chapter-track"));
    expect(h.seek).toHaveBeenCalled();
  });
});

describe("the switch", () => {
  it("v1 keeps the current studio; v2 draws the new layout inside the staff surface", () => {
    open("v1");
    expect(screen.getByTestId("old-topbar")).toHaveTextContent("Fixture lecture");
    expect(screen.queryByRole("region", { name: "Lecture outline" })).toBeNull();
    cleanup();

    const { container } = open("v2");
    expect(screen.queryByTestId("old-topbar")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Fixture lecture" })).toBeInTheDocument();
    expect(container.querySelector(".staff-v2")).toHaveAttribute("data-staff-theme", "light");
    expect(within(outline()).getByText("Fixture intro")).toBeInTheDocument();
    expect(within(outline()).getByText("Fixture question two")).toBeInTheDocument();
    expect(screen.getByTestId("studio-v2-chapter-track")).toBeInTheDocument();
    expect(screen.getByTestId("studio-v2-question-track")).toBeInTheDocument();
  });

  it("while the switch is loading: the studio's own loading state, neither layout", () => {
    open("loading");
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.getByTestId("old-topbar")).toHaveTextContent("Lecture studio");
    expect(screen.queryByText("Fixture lecture")).toBeNull();
  });

  it("v2 /studio/lectures/new creates the lecture hidden (owner decision §6.2) and the header says so", async () => {
    h.createLecture.mockImplementation(() => ({ unwrap: async () => ({ id: 9 }) }));
    h.data.useGetStudioLectureQuery = { ...LECTURE, id: 9, title: "Fixture new", published: false };
    open("v2", ALL, "/studio/lectures/new");
    fireEvent.change(screen.getByRole("textbox", { name: "Lecture title" }), { target: { value: " Fixture new " } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create and continue to upload" })); });
    expect(h.createLecture).toHaveBeenCalledTimes(1);
    expect(h.createLecture).toHaveBeenCalledWith({ title: "Fixture new", is_active: false });
    expect(await screen.findByTestId("studio-v2-publish-state")).toHaveTextContent("Hidden from students");
  });

  it("v1 /studio/lectures/new sends the same body as before (no is_active)", async () => {
    h.createLecture.mockImplementation(() => ({ unwrap: async () => ({ id: 9 }) }));
    open("v1", ALL, "/studio/lectures/new");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " Fixture new " } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create and continue to upload" })); });
    expect(h.createLecture).toHaveBeenCalledTimes(1);
    expect(h.createLecture.mock.calls[0][0]).toStrictEqual({ title: "Fixture new" });
  });

  it("reads exactly the feature keys of the screen it replaces", () => {
    const keys = (src: string) => [...src.matchAll(/useFeature\("([a-z_]+)"\)/g)].map((m) => m[1]).sort();
    expect(keys(newPage)).toEqual(keys(oldPage));
    expect(keys(newPage)).toEqual(["interactive_questions", "lecture_chapters", "vstream_video"]);
  });

  it("draws the VStream panel only while its feature is on, in both layouts", () => {
    for (const version of ["v1", "v2"] as const) for (const on of [false, true]) {
      const { container } = open(version, ["lecture_studio", ...(on ? ["vstream_video"] : [])]);
      expect(container.querySelectorAll("[data-vstream-panel]")).toHaveLength(on ? 1 : 0);
      cleanup();
    }
  });
});

describe("v2: the same actions call the same mutations", () => {
  it("removing the selected question asks first, then deletes it", async () => {
    open("v2");
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(within(inspector()).getByText("Selected question")).toBeInTheDocument();
    expect(within(inspector()).getByText("Fixture right")).toBeInTheDocument();

    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove question" }));
    expect(h.deleteCheckpoint).not.toHaveBeenCalled();
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove question" }));
    expect(confirm).toHaveBeenCalledWith("Remove this question from the video?");
    expect(h.deleteCheckpoint).toHaveBeenCalledWith({ id: 4, cp: 1 });
  });

  it("chapters are saved as one set through the chapter editor", async () => {
    open("v2");
    await act(async () => { fireEvent.click(within(inspector()).getByRole("button", { name: "Save chapters" })); });
    expect(h.saveChapters).toHaveBeenCalledWith({ id: 4, chapters: [{ title: "Fixture intro", start_seconds: 0 }, { title: "Fixture rule", start_seconds: 200 }] });
  });

  it("an invalid chapter time is refused before any call, as today", async () => {
    open("v2");
    fireEvent.change(within(inspector()).getAllByRole("textbox", { name: "Chapter start (m:ss)" })[1], { target: { value: "3:75" } });
    await act(async () => { fireEvent.click(within(inspector()).getByRole("button", { name: "Save chapters" })); });
    expect(h.saveChapters).not.toHaveBeenCalled();
    expect(within(inspector()).getByRole("alert")).toHaveTextContent("3:75");
  });

  it("+ Add question pauses the preview and opens the studio's question window", () => {
    open("v2");
    fireEvent.click(within(outline()).getByRole("button", { name: "Add question" }));
    expect(h.pause).toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Add question" })).toBeInTheDocument();
  });

  it("video settings hold the same upload panel, only for a staff member who may edit", () => {
    open("v2");
    fireEvent.click(screen.getByRole("tab", { name: "Video settings" }));
    expect(within(inspector()).getByText("Replace video")).toBeInTheDocument();
    expect(within(inspector()).getByRole("button", { name: "Upload" })).toBeDisabled();
    cleanup();

    h.data.useGetStudioLectureQuery = { ...LECTURE, can_edit: false };
    open("v2");
    expect(screen.queryByRole("tab", { name: "Video settings" })).toBeNull();
    expect(within(outline()).queryByRole("button", { name: "Add question" })).toBeNull();
    expect(within(outline()).queryByRole("button", { name: "Edit chapters" })).toBeNull();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(within(inspector()).queryByRole("button", { name: "Remove question" })).toBeNull();
    expect(within(inspector()).queryByRole("button", { name: "Edit question" })).toBeNull();
  });
});

describe("v2: preview as student keeps the seek guard", () => {
  it("no seek past an unanswered question, from the outline, the timeline or the skip buttons", () => {
    open("v2");
    fireEvent.click(screen.getByRole("button", { name: "Preview as student" }));
    expect(h.seek).toHaveBeenLastCalledWith(0);

    fireEvent.click(within(outline()).getByText("Fixture question two")); // at 1:30, past the open one at 0:30
    expect(h.seek).toHaveBeenLastCalledWith(30);
    fireEvent.click(within(outline()).getByText("Fixture rule")); // chapter at 3:20
    expect(h.seek).toHaveBeenLastCalledWith(30);
    fireEvent.click(screen.getByRole("button", { name: "Forward 5 seconds" }));
    expect(h.seek).toHaveBeenLastCalledWith(5);

    // a question diamond selects nothing and moves nothing in student view, as the old timeline
    const calls = h.seek.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Question at 1:30" }));
    expect(h.seek.mock.calls.length).toBe(calls);
  });

  it("outside student view the same clicks go where they point", () => {
    open("v2");
    fireEvent.click(within(outline()).getByText("Fixture rule"));
    expect(h.seek).toHaveBeenLastCalledWith(200);
  });
});

describe("v2: features off hide the same parts", () => {
  it("interactive_questions off: no question track, no questions, no add, no student preview", () => {
    open("v2", ["lecture_studio", "lecture_chapters"]);
    expect(screen.queryByTestId("studio-v2-question-track")).toBeNull();
    expect(within(outline()).queryByText("Fixture question one")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview as student" })).toBeNull();
    expect(screen.getByTestId("studio-v2-chapter-track")).toBeInTheDocument();
  });

  it("lecture_chapters off: no chapter track, no chapter rows, no chapter editor", () => {
    open("v2", ["lecture_studio", "interactive_questions"]);
    expect(screen.queryByTestId("studio-v2-chapter-track")).toBeNull();
    expect(within(outline()).queryByText("Fixture intro")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit chapters" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save chapters" })).toBeNull();
    expect(screen.getByTestId("studio-v2-question-track")).toBeInTheDocument();
  });

  it("both off: no outline and no timeline, only the video and its settings", () => {
    open("v2", ["lecture_studio"]);
    expect(screen.queryByRole("region", { name: "Lecture outline" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Timeline" })).toBeNull();
    expect(screen.getByTestId("player")).toBeInTheDocument();
    expect(within(inspector()).getByText("Replace video")).toBeInTheDocument();
  });
});

describe("opened from a course (design fix plan PR 15)", () => {
  it("names the course after the studio title and leads back to it; without one, back to the library as before", () => {
    open("v2", ALL, "/studio/lectures/4?course=3");
    expect(document.querySelector("[data-studio-course]")).toHaveTextContent("Fixture course");
    expect(document.querySelector("[data-studio-back]")).toHaveAttribute("href", "/courses/3");
    cleanup();
    open("v2", ALL, "/studio/lectures/4");
    expect(document.querySelector("[data-studio-course]")).toBeNull();
    expect(document.querySelector("[data-studio-back]")).toHaveAttribute("href", "/library");
  });
});

describe("v2: “Edit chapters” in the outline opens chapter editing (owner's demo: it did nothing)", () => {
  const editChapters = () => fireEvent.click(within(outline()).getByRole("button", { name: "Edit chapters" }));
  const chaptersPanel = () => screen.getByTestId("studio-v2-chapters");
  let scrolled: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled as unknown as Element["scrollIntoView"];
  });

  it("with the editor already the open panel: brings it into view, focuses the first chapter title, highlights it", () => {
    open("v2");
    expect(within(inspector()).getByRole("button", { name: "Save chapters" })).toBeInTheDocument();
    expect(chaptersPanel()).not.toHaveAttribute("data-flash");
    editChapters();
    expect(document.activeElement).toBe(within(chaptersPanel()).getAllByRole("textbox", { name: "Chapter title" })[0]);
    expect(document.activeElement).toHaveValue("Fixture intro");
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(chaptersPanel()).toHaveAttribute("data-flash", "true");
    // the highlight stays while the staff member works in the editor and goes when focus leaves it
    fireEvent.blur(document.activeElement as HTMLElement, { relatedTarget: within(chaptersPanel()).getByRole("button", { name: "Save chapters" }) });
    expect(chaptersPanel()).toHaveAttribute("data-flash", "true");
    fireEvent.blur(document.activeElement as HTMLElement, { relatedTarget: screen.getByRole("button", { name: "Preview as student" }) });
    expect(chaptersPanel()).not.toHaveAttribute("data-flash");
  });

  it("every press acts, not only the first", () => {
    open("v2");
    editChapters();
    (document.activeElement as HTMLElement).blur();
    editChapters();
    expect(document.activeElement).toHaveValue("Fixture intro");
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it("from a selected question, the inspector switches to the chapter editor", () => {
    open("v2");
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(within(inspector()).queryByRole("button", { name: "Save chapters" })).toBeNull();
    editChapters();
    expect(within(inspector()).getByRole("button", { name: "Save chapters" })).toBeInTheDocument();
    expect(document.activeElement).toHaveValue("Fixture intro");
  });

  it("from Video settings, it returns to the content tab with the chapter editor", () => {
    open("v2");
    fireEvent.click(screen.getByRole("tab", { name: "Video settings" }));
    expect(within(inspector()).queryByRole("button", { name: "Save chapters" })).toBeNull();
    editChapters();
    expect(screen.getByRole("tab", { name: "Chapters and questions" })).toHaveAttribute("aria-selected", "true");
    expect(within(inspector()).getByRole("button", { name: "Save chapters" })).toBeInTheDocument();
  });

  it("a lecture without chapters: focus lands on adding the first one", () => {
    h.data.useGetStudioChaptersQuery = [];
    open("v2");
    editChapters();
    expect(document.activeElement).toBe(within(chaptersPanel()).getByRole("button", { name: /Add chapter at 0:00/ }));
  });

  it("the edit it opens saves with the same chapters call", async () => {
    open("v2");
    editChapters();
    fireEvent.change(document.activeElement as HTMLElement, { target: { value: "Fixture opening" } });
    await act(async () => { fireEvent.click(within(inspector()).getByRole("button", { name: "Save chapters" })); });
    expect(h.saveChapters).toHaveBeenCalledWith({ id: 4, chapters: [
      { title: "Fixture opening", start_seconds: 0 }, { title: "Fixture rule", start_seconds: 200 },
    ] });
  });
});
