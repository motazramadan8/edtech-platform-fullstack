import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext } from "@/lib/uiVersion";
import LectureStudioPage from "../LectureStudioPage";
import { nextSaveState, saveState } from "./saveState";

/* The second round of owner fixes to the redesigned studio (staff_ui_v2): a filled "add question" button, the
   selected question's card over the video whenever the preview stands on it, publishing (the lecture's existing
   is_active, through the studio's publish action), inline editing of the question's text and choices through the
   question bank's own update, a header save state that keeps a refused save, and a readable seek slider. */
const h = vi.hoisted(() => ({
  features: [] as string[],
  seek: vi.fn(), play: vi.fn(), pause: vi.fn(),
  onTime: null as null | ((t: { current: number; duration: number; playing: boolean }) => void),
  data: {} as Record<string, unknown>,
  publish: vi.fn(), saveQuestion: vi.fn(), refetchCheckpoints: vi.fn(),
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), { useListQuestionsQuery: { count: 0, results: [] }, useListTopicsQuery: [] },
    { useSaveQuestionMutation: h.saveQuestion }));
vi.mock("@/services/studioApi", async (orig) => {
  const stubbed = (await import("@/test/apiStubs")).stubHooks(await orig(), h.data, { usePublishStudioLectureMutation: h.publish });
  return {
    ...stubbed,
    useGetStudioCheckpointsQuery: () => ({ data: h.data.useGetStudioCheckpointsQuery, isLoading: false, refetch: h.refetchCheckpoints }),
  };
});
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="old-topbar">{title}</h1> }));
vi.mock("../StudioPlayer", async (orig) => ({
  ...(await orig()),
  StudioPlayer: (props: { onControl: (c: unknown) => void; onTime: typeof h.onTime; overlay?: ReactNode }) => {
    h.onTime = props.onTime;
    props.onControl({ seek: h.seek, play: h.play, pause: h.pause });
    return <div data-testid="player">{props.overlay}</div>;
  },
}));

const choice = (id: number, text: string, is_correct: boolean, order: number) => ({ id, text, is_correct, order });
const cp = (id: number, at: number, text: string, question_type = "MCQ") => ({
  id, at_seconds: at, on_wrong: "retry" as const, is_active: true, past_end: false, feedback_correct: "", feedback_wrong: "", attempts: 0,
  question: { id: id * 10, question_type, text, max_selections: null, choices: [choice(id * 100 + 1, "Fixture right", true, 0), choice(id * 100 + 2, "Fixture wrong", false, 1)] },
});
const LECTURE = {
  id: 4, title: "Fixture lecture", description: "", video_provider: "", has_video: true, can_edit: true, published: false,
  preview: { kind: "url", src: "https://example.test/v.mp4" }, metadata_status: "READY", hls_status: "READY", duration_seconds: 600,
  renditions: [], video_source: "UPLOAD", out_of_range: { chapters: 0, checkpoints: 0 },
};
const ALL = ["lecture_studio", "lecture_chapters", "interactive_questions"];
const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });
const EDITOR = staff(["courses.view_lecture", "courses.change_lecture", "courses.view_question", "courses.change_question"]);

beforeEach(() => {
  Object.assign(h.data, {
    useGetStudioLectureQuery: LECTURE,
    useGetStudioChaptersQuery: [{ title: "Fixture intro", start_seconds: 0 }, { title: "Fixture rule", start_seconds: 200 }],
    useGetStudioCheckpointsQuery: [cp(1, 30, "Fixture question one"), cp(2, 250, "Fixture question two")],
  });
  h.publish.mockImplementation(() => ({ unwrap: async () => ({}) }));
  h.saveQuestion.mockImplementation(() => ({ unwrap: async () => ({}) }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); h.onTime = null; });

/** the studio in a store holding the signed-in staff profile, as the app shell leaves it */
function open(me: StaffMe | null = EDITOR) {
  h.features = ALL;
  const queries = me ? { "getStaffMe(undefined)": { status: "fulfilled", endpointName: "getStaffMe", requestId: "x", data: me } } : {};
  const store = configureStore({ reducer: { api: () => ({ queries, mutations: {}, provided: {}, subscriptions: {}, config: {} }) } });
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
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const card = () => screen.queryByTestId("studio-v2-question-card");

describe("the add question button", () => {
  it("is the primary filled button", () => {
    open();
    const add = within(outline()).getByRole("button", { name: /Add question/ });
    expect(add.className).toMatch(/\bbg-ui-primary\b/);
    expect(add.className).toMatch(/\btext-ui-on-primary\b/);
    expect(add.className).not.toMatch(/bg-ui-accent/);
  });
});

describe("the selected question's card over the video", () => {
  it("a timeline diamond pauses the preview on its question, and the card shows there", () => {
    open();
    expect(card()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Question at 4:10" }));
    expect(h.pause).toHaveBeenCalled();
    expect(h.seek).toHaveBeenLastCalledWith(250);
    act(() => h.onTime?.({ current: 250, duration: 600, playing: false }));
    expect(card()).toHaveTextContent("Fixture question two");
    expect(card()?.parentElement).toHaveClass("pointer-events-none");
  });

  it("the outline does the same", () => {
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(h.pause).toHaveBeenCalled();
    expect(h.seek).toHaveBeenLastCalledWith(30);
    act(() => h.onTime?.({ current: 30, duration: 600, playing: false }));
    expect(card()).toHaveTextContent("Fixture question one");
  });

  it("marks the correct choice and is never drawn in student view", () => {
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    act(() => h.onTime?.({ current: 30, duration: 600, playing: false }));
    expect(within(card() as HTMLElement).getByText("Fixture right").parentElement?.className).toMatch(/\bborder-ui-primary\b/);
    fireEvent.click(screen.getByRole("button", { name: "Preview as student" }));
    expect(card()).toBeNull();
  });

  it("a Vimeo preview reports no time: the card shows while the question is selected", () => {
    h.data.useGetStudioLectureQuery = { ...LECTURE, preview: { kind: "vimeo", src: "123" } };
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(card()).toHaveTextContent("Fixture question one");
  });

  it("an existing Vimeo lecture still previews, and the Video tab tells staff to replace it (Vimeo is retired)", () => {
    h.data.useGetStudioLectureQuery = { ...LECTURE, video_source: "EXTERNAL", preview: { kind: "vimeo", src: "123" } };
    open();
    fireEvent.click(screen.getByRole("tab", { name: "Video settings" }));
    expect(screen.getByTestId("studio-vimeo-retired")).toHaveTextContent(/replace it with a YouTube link or an upload/);
    cleanup();
    h.data.useGetStudioLectureQuery = { ...LECTURE, video_source: "EXTERNAL", preview: { kind: "youtube", src: "dQw4w9WgXcQ" } };
    open();
    fireEvent.click(screen.getByRole("tab", { name: "Video settings" }));
    expect(screen.queryByTestId("studio-vimeo-retired")).toBeNull();
  });
});

describe("publishing", () => {
  it("shows the state and publishes a hidden lecture through the studio's publish action", async () => {
    open();
    expect(screen.getByTestId("studio-v2-publish-state")).toHaveTextContent("Hidden from students");
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(h.publish).toHaveBeenCalledWith({ id: 4, published: true }));
  });

  it("a published lecture can be hidden again", async () => {
    h.data.useGetStudioLectureQuery = { ...LECTURE, published: true };
    open();
    expect(screen.getByTestId("studio-v2-publish-state")).toHaveTextContent("Published");
    fireEvent.click(screen.getByRole("button", { name: "Hide from students" }));
    await waitFor(() => expect(h.publish).toHaveBeenCalledWith({ id: 4, published: false }));
  });

  it("a refused publish says so", async () => {
    h.publish.mockImplementation(() => ({ unwrap: async () => { throw { status: 403 }; } }));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not change publishing");
  });

  it("only for a staff member who may edit the lecture; the state still shows", () => {
    h.data.useGetStudioLectureQuery = { ...LECTURE, can_edit: false };
    open();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.getByTestId("studio-v2-publish-state")).toBeInTheDocument();
  });

  it("nothing about publishing without the server's state (no publish action there)", () => {
    const { published: _omit, ...old } = LECTURE;
    void _omit;
    h.data.useGetStudioLectureQuery = old;
    open();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByTestId("studio-v2-publish-state")).toBeNull();
  });
});

describe("editing the selected question in the side panel", () => {
  it("saves the text and the choices through the question bank's update, then reloads the lecture's questions", async () => {
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    const panel = inspector();
    const save = within(panel).getByRole("button", { name: "Save question" });
    expect(save).toBeDisabled();
    fireEvent.change(within(panel).getByRole("textbox", { name: "Question text" }), { target: { value: "Fixture question one, edited" } });
    fireEvent.change(within(panel).getByRole("textbox", { name: "Choice 2" }), { target: { value: "Fixture wrong, edited" } });
    fireEvent.click(within(panel).getByRole("radio", { name: "Correct answer: Fixture wrong, edited" }));
    fireEvent.click(save);
    await waitFor(() => expect(h.saveQuestion).toHaveBeenCalledWith({
      id: 10,
      body: {
        text: "Fixture question one, edited",
        choices: [
          { id: 101, text: "Fixture right", is_correct: false, order: 0 },
          { id: 102, text: "Fixture wrong, edited", is_correct: true, order: 1 },
        ],
      },
    }));
    await waitFor(() => expect(h.refetchCheckpoints).toHaveBeenCalled());
  });

  it("keeps a typed question text and photo description when the questions are read again with a new photo address", async () => {
    const withPhoto = (token: number) => {
      const one = cp(1, 30, "Fixture question one");
      return [{ ...one, question: { ...one.question, image_url: `https://fixture.test/q.png?token=${token}`, image_alt: "Saved description" } }];
    };
    h.data.useGetStudioCheckpointsQuery = withPhoto(1);
    h.refetchCheckpoints.mockImplementation(() => {
      h.data.useGetStudioCheckpointsQuery = withPhoto(2);
      return { unwrap: async () => withPhoto(2) };
    });
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    act(() => h.onTime?.({ current: 30, duration: 600, playing: false }));
    const text = within(inspector()).getByRole("textbox", { name: "Question text" });
    const description = within(inspector()).getByRole("textbox", { name: /Photo description/ });
    fireEvent.change(text, { target: { value: "Typed, not saved" } });
    fireEvent.change(description, { target: { value: "Also typed" } });
    // the card's photo link has ended: the studio reads the lecture's questions again
    await act(async () => { fireEvent.error(within(card() as HTMLElement).getByRole("img")); });
    expect(h.refetchCheckpoints).toHaveBeenCalled();
    act(() => h.onTime?.({ current: 30.5, duration: 600, playing: false }));
    expect(within(inspector()).getByRole("img", { name: "Question photo preview" })).toHaveAttribute("src", "https://fixture.test/q.png?token=2");
    expect(within(inspector()).getByRole("textbox", { name: "Question text" })).toHaveValue("Typed, not saved");
    expect(within(inspector()).getByRole("textbox", { name: /Photo description/ })).toHaveValue("Also typed");
  });

  it("undo puts the question back; a refused save shows the server's message and reloads nothing", async () => {
    h.saveQuestion.mockImplementation(() => ({ unwrap: async () => { throw { status: 403, data: { detail: "Fixture refused" } }; } }));
    open();
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    const panel = inspector();
    const text = within(panel).getByRole("textbox", { name: "Question text" });
    fireEvent.change(text, { target: { value: "Changed" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Undo changes" }));
    expect(text).toHaveValue("Fixture question one");
    fireEvent.change(text, { target: { value: "Changed" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save question" }));
    expect(await within(panel).findByText("Fixture refused")).toBeInTheDocument();
    expect(h.refetchCheckpoints).not.toHaveBeenCalled();
  });

  it("multi-select keeps several correct choices; true / false keeps its two fixed texts", () => {
    h.data.useGetStudioCheckpointsQuery = [cp(1, 30, "Fixture multi", "MULTI_SELECT"), cp(2, 250, "Fixture true false", "TRUE_FALSE")];
    open();
    fireEvent.click(within(outline()).getByText("Fixture multi"));
    fireEvent.click(within(inspector()).getByRole("checkbox", { name: "Correct answer: Fixture wrong" }));
    expect(within(inspector()).getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked)).toHaveLength(2);
    fireEvent.click(within(outline()).getByText("Fixture true false"));
    expect(within(inspector()).getByRole("textbox", { name: "Choice 1" })).toBeDisabled();
  });

  it("read-only without the bank's change permission, and in student view", () => {
    open(staff(["courses.view_lecture", "courses.change_lecture", "courses.view_question"]));
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(within(inspector()).queryByRole("textbox")).toBeNull();
    expect(within(inspector()).getByText("Fixture question one")).toBeInTheDocument();
    cleanup();

    open();
    fireEvent.click(screen.getByRole("button", { name: "Preview as student" }));
    fireEvent.click(within(outline()).getByText("Fixture question one"));
    expect(within(inspector()).queryByRole("textbox")).toBeNull();
  });
});

describe("the header's save state", () => {
  it("keeps a refused save after its editor closed (the store entry is gone), until a later save succeeds", () => {
    const failed = nextSaveState({ a: { endpointName: "saveStudioChapters", status: "rejected", startedTimeStamp: 5 } }, null);
    expect(failed.state).toBe("failed");
    const afterClose = nextSaveState({}, failed.last);
    expect(afterClose.state).toBe("failed");
    expect(nextSaveState({ b: { endpointName: "publishStudioLecture", status: "fulfilled", startedTimeStamp: 6, fulfilledTimeStamp: 7 } }, afterClose.last).state)
      .toBe("saved");
  });

  it("a background duration write never shows; publishing does", () => {
    expect(saveState({ a: { endpointName: "recordDuration", status: "rejected", startedTimeStamp: 2 } })).toBe("saved");
    expect(saveState({ a: { endpointName: "recordDuration", status: "pending", startedTimeStamp: 2 } })).toBe("saved");
    expect(saveState({ a: { endpointName: "publishStudioLecture", status: "pending", startedTimeStamp: 2 } })).toBe("saving");
  });
});

describe("the seek slider", () => {
  it("reads as a time, not raw seconds", () => {
    open();
    act(() => h.onTime?.({ current: 75, duration: 600, playing: false }));
    expect(screen.getByRole("slider", { name: "Seek" })).toHaveAttribute("aria-valuetext", "1:15 of 10:00");
  });
});
