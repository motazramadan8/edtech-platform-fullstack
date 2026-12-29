import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext } from "@/lib/confirm";
import { ReadOnlyContext } from "@/lib/suspension";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import { CourseBuilderPage } from "../CourseBuilderPage";

/* The redesigned course builder (staff_ui_v2): it renders the same data, and every action calls the same
   mutation with the same arguments as the current builder. Made-up fixture data only. */
const h = vi.hoisted(() => {
  const done = (value: unknown = {}) => () => ({ unwrap: async () => value });
  return {
    features: [] as string[],
    me: undefined as unknown,
    lib: {
      useGetCourseTreeQuery: {
        items: [
          { placement_id: 21, kind: "module", order: 0, item: { id: 5, title: "Fixture unit one", is_active: true }, children: [
            { placement_id: 11, kind: "lecture", order: 0, children: [], item: { id: 7, title: "Fixture lecture A", is_active: true, duration: 12, duration_seconds: 725, checkpoint_count: 3, video_source: "UPLOAD" } },
            { placement_id: 12, kind: "document", order: 1, children: [], item: { id: 8, title: "Fixture file", is_active: true, content_type: "application/pdf", file_size: 2_400_000 } },
            { placement_id: 13, kind: "assessment", order: 2, children: [], item: { id: 9, title: "Fixture exam", is_active: false, question_count: 4, total_marks: "20.00", assessment_type: "EXAM" } },
          ] },
          { placement_id: 22, kind: "module", order: 1, item: { id: 6, title: "Fixture unit two", is_active: true }, children: [] },
        ],
      },
      useGetLibraryItemQuery: { id: 7, title: "Fixture lecture A", description: "", is_active: true, can_edit: true, usage_count: 1, video_source: "EXTERNAL", video_url: "https://example.test/v" },
    } as Record<string, unknown>,
    courses: {
      useGetCourseQuery: { id: 3, title: "Fixture course", description: "Fixture description", thumbnail: null, price: "250.00", is_active: false, is_for_all_systems: true, education_systems: [], english_level: null, order: 1, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", audiences: [] },
      useGetEnrollmentsQuery: { count: 1, page: 1, results: [{ id: 1, student_name: "Fixture Student", user_phone: "01000000001", source: "ADMIN", source_display: "Admin grant", created_at: "2026-01-03T00:00:00Z" }] },
    } as Record<string, unknown>,
    m: {} as Record<string, ReturnType<typeof vi.fn>>,
    done,
  };
});
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.lib, h.m));
vi.mock("@/services/coursesApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.courses, h.m));
vi.mock("@/services/locksApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), { useGetCourseLocksQuery: [] }));
vi.mock("@/services/settingsApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const ALL_FLAGS = ["lecture_studio", "lecture_chapters", "interactive_questions"];
const EDITOR = ["courses.view_course", "courses.change_course", "courses.publish_course", "courses.change_contentplacement", "courses.change_lecture", "courses.view_lecture", "payments.view_enrollment"];
const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

beforeEach(() => {
  for (const name of ["useReorderPlacementsMutation", "useUpdateLibraryItemMutation", "useMovePlacementMutation", "useRemovePlacementMutation", "useUpdateCourseMutation"]) {
    h.m[name] = vi.fn(h.done());
  }
  h.m.useDuplicateLibraryItemMutation = vi.fn(h.done({ title: "Fixture lecture A (copy)" }));
});
afterEach(() => { cleanup(); h.features = []; h.me = undefined; delete h.lib.useGetUsagesQuery; });

function renderBuilder({ version = "v2", features = ALL_FLAGS, perms = EDITOR, entry = "/courses/3", paused = false }: { version?: UiVersion; features?: string[]; perms?: string[]; entry?: string; paused?: boolean } = {}) {
  h.features = features;
  h.me = staff(perms);
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={() => Promise.resolve(true)}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <ReadOnlyContext.Provider value={paused}>
            <MemoryRouter initialEntries={[entry]}>
              <Routes><Route path="/courses/:courseId" element={<CourseBuilderPage />} /></Routes>
            </MemoryRouter>
          </ReadOnlyContext.Provider>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}

const inspector = () => screen.getByRole("complementary", { name: "Item details" });
const select = (title: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^(\\d+\\. )?${title}`) }));

describe("course builder: the staff_ui_v2 switch", () => {
  it("draws the current builder for v1 and the redesigned one for v2", () => {
    const v1 = renderBuilder({ version: "v1" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Course builder — Fixture course");
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    cleanup();

    const v2 = renderBuilder({ version: "v2" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Fixture course");
    expect(v2.container.querySelector(".staff-v2")).not.toBeNull();
  });

  it("waits for the config: neither screen while the version is loading", () => {
    const { container } = renderBuilder({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(screen.queryByText("Fixture course")).toBeNull();
  });
});

describe("course builder v2", () => {
  it("renders the course, its status and totals, and the curriculum from the fixture", () => {
    renderBuilder();
    expect(within(screen.getByRole("heading", { level: 1 }).parentElement!).getByText("Hidden from students")).toBeInTheDocument();
    expect(screen.getByText("2 units · 1 lecture · 1 file · 1 exam · 12 min")).toBeInTheDocument();
    expect(screen.getByText("1. Fixture unit one")).toBeInTheDocument();
    expect(screen.getByText("2. Fixture unit two")).toBeInTheDocument();
    for (const title of ["Fixture lecture A", "Fixture file", "Fixture exam"]) expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText("4 questions")).toBeInTheDocument();
    expect(within(inspector()).getByText(/Select a unit or an item/)).toBeInTheDocument();
  });

  it("rows name the kind as the board does and show the real length, in-video questions and file size", () => {
    renderBuilder();
    const kinds = [...document.querySelectorAll("[data-row-kind]")].map((x) => x.textContent);
    expect(kinds).toEqual(["Video", "PDF file", "Exam"]);
    const extras = [...document.querySelectorAll("[data-row-extra]")].map((x) => x.textContent);
    expect(extras.slice(0, 2)).toEqual(["12:05", "2.3 MB"]);
    expect(document.querySelector("[data-in-video]")).toHaveTextContent("3 in-video questions");
  });

  it("publishes with the same course update as the current builder", () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(h.m.useUpdateCourseMutation).toHaveBeenCalledWith({ id: 3, is_active: true });
  });

  it("offers Publish / Hide only with courses.publish_course, which the server asks for any is_active change", () => {
    renderBuilder({ perms: EDITOR.filter((p) => p !== "courses.publish_course") });
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Hide from students/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument(); // details stay editable
  });

  it("opening the students tab sends no mutation: only its enrollment list is read", () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("tab", { name: "Students" }));
    expect(screen.getByText("Fixture Student")).toBeInTheDocument();
    for (const [name, fn] of Object.entries(h.m)) expect(fn, name).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a refused publish does not follow the staff member to the students tab (owner's demo)", async () => {
    h.m.useUpdateCourseMutation = vi.fn(() => ({
      unwrap: async () => { throw { status: 400, data: { is_active: ["Fixture refusal"] } }; },
    }));
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText(/Fixture refusal/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Students" }));
    expect(screen.queryByText(/Fixture refusal/)).toBeNull();
    expect(screen.getByText("Fixture Student")).toBeInTheDocument();
    expect(h.m.useUpdateCourseMutation).toHaveBeenCalledTimes(1); // the press, nothing on opening the tab
  });

  it("saves details and price with the same PATCH as “Save details”", async () => {
    renderBuilder();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Fixture course renamed" } });
    fireEvent.click(screen.getByRole("tab", { name: "Price" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), { target: { value: "300" } });
    fireEvent.click(save);
    await waitFor(() => expect(h.m.useUpdateCourseMutation).toHaveBeenCalledWith({
      id: 3, title: "Fixture course renamed", description: "Fixture description", price: "300.00", english_level: null, order: 1,
    }));
  });

  it("reorders, moves, hides, copies and removes with the same mutations and arguments", async () => {
    renderBuilder();
    select("Fixture file");
    const panel = inspector();
    expect(within(panel).getByText("Position 2 of 3")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Move up" }));
    expect(h.m.useReorderPlacementsMutation).toHaveBeenLastCalledWith({ course: undefined, parent_module: 5, ordered_ids: [12, 11, 13] });
    fireEvent.click(within(panel).getByRole("button", { name: "Move down" }));
    expect(h.m.useReorderPlacementsMutation).toHaveBeenLastCalledWith({ course: undefined, parent_module: 5, ordered_ids: [11, 13, 12] });

    fireEvent.change(within(panel).getByRole("combobox", { name: "Move to" }), { target: { value: "6" } });
    expect(h.m.useMovePlacementMutation).toHaveBeenCalledWith({ id: 12, parent_module: 6 });
    fireEvent.change(within(panel).getByRole("combobox", { name: "Move to" }), { target: { value: "root" } });
    expect(h.m.useMovePlacementMutation).toHaveBeenLastCalledWith({ id: 12, course: 3 });

    fireEvent.click(within(panel).getByRole("button", { name: /^Hide/ }));
    expect(h.m.useUpdateLibraryItemMutation).toHaveBeenCalledWith({ kind: "document", id: 8, body: { is_active: false } });

    fireEvent.click(within(panel).getByRole("button", { name: "Copy to library" }));
    await waitFor(() => expect(h.m.useDuplicateLibraryItemMutation).toHaveBeenCalledWith({ kind: "document", id: 8 }));
    expect(await within(panel).findByText("Copied to the library as “Fixture lecture A (copy)”.")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.m.useRemovePlacementMutation).toHaveBeenCalledWith(12));
  });

  it("drag and drop reorders inside the same unit with the same reorder call", () => {
    renderBuilder();
    const row = (title: string) => screen.getByText(title).closest("[role='treeitem']")!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(row("Fixture exam"), { dataTransfer });
    fireEvent.dragOver(row("Fixture lecture A"), { dataTransfer });
    fireEvent.drop(row("Fixture lecture A"), { dataTransfer });
    expect(h.m.useReorderPlacementsMutation).toHaveBeenCalledWith({ course: undefined, parent_module: 5, ordered_ids: [13, 11, 12] });
  });

  it("service paused: no drag handles, nothing draggable, and a drop reorders nothing", () => {
    renderBuilder({ paused: true });
    const row = (title: string) => screen.getByText(title).closest("[role='treeitem']")!;
    expect(document.querySelector("[draggable='true']")).toBeNull();
    expect(document.querySelector(".cursor-grab")).toBeNull();
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(row("Fixture exam"), { dataTransfer });
    fireEvent.dragOver(row("Fixture lecture A"), { dataTransfer });
    fireEvent.drop(row("Fixture lecture A"), { dataTransfer });
    expect(h.m.useReorderPlacementsMutation).not.toHaveBeenCalled();
  });

  it("units at the course root reorder against the course", () => {
    renderBuilder();
    select("Fixture unit two");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Move up" }));
    expect(h.m.useReorderPlacementsMutation).toHaveBeenCalledWith({ course: 3, parent_module: undefined, ordered_ids: [22, 21] });
  });

  it("shows Open in studio only when useCanOpenStudio allows it, with the studio's target", () => {
    renderBuilder();
    select("Fixture lecture A");
    expect(within(inspector()).getByRole("link", { name: "Open in studio" })).toHaveAttribute("href", "/studio/lectures/7?course=3"); // the course travels along for the studio breadcrumb (PR 15)
    cleanup();

    renderBuilder({ features: ["lecture_chapters", "interactive_questions"] }); // lecture_studio off
    select("Fixture lecture A");
    expect(within(inspector()).queryByRole("link", { name: "Open in studio" })).toBeNull();
    cleanup();

    renderBuilder({ perms: EDITOR.filter((p) => p !== "courses.view_lecture") }); // no studio permission
    select("Fixture lecture A");
    expect(within(inspector()).queryByRole("link", { name: "Open in studio" })).toBeNull();
  });

  it("the Edit window keeps its own studio entry point", () => {
    renderBuilder();
    select("Fixture lecture A");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Edit" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Open in studio" })).toHaveAttribute("href", "/studio/lectures/7");
  });

  it("is read-only for a role without the edit permissions, as the current builder", () => {
    renderBuilder({ perms: ["courses.view_course"] });
    expect(screen.getByRole("note")).toHaveTextContent("Read-only");
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to course" })).toBeNull();
    select("Fixture file");
    for (const name of ["Edit", "Move up", "Move down", "Remove", "Copy to library"]) {
      expect(within(inspector()).getByRole("button", { name })).toBeDisabled();
    }
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByRole("textbox", { name: "Title" })).toBeDisabled();
  });

  it("every unit and row has a visible-to-students switch; a hidden item carries the badge (§18)", () => {
    renderBuilder();
    const row = (title: string) => screen.getByText(title).closest("[role='treeitem']") as HTMLElement;
    // the hidden exam: badge on its row, its switch offers "Show"
    expect(within(row("Fixture exam")).getByText("Hidden from students")).toBeInTheDocument();
    const show = within(row("Fixture exam")).getByRole("button", { name: "Show “Fixture exam” to students" });
    expect(show).toHaveAttribute("data-visibility", "hidden");
    expect(show).toHaveAttribute("title", "Hidden from students · applies in every course that uses it");
    // a visible lecture: no badge, its switch offers "Hide"
    expect(within(row("Fixture lecture A")).queryByText("Hidden from students")).toBeNull();
    const hideLecture = within(row("Fixture lecture A")).getByRole("button", { name: "Hide “Fixture lecture A” from students" });
    expect(hideLecture).toHaveAttribute("data-visibility", "visible");
    // the same library PATCH of is_active as the inspector's Hide / Show
    fireEvent.click(show);
    expect(h.m.useUpdateLibraryItemMutation).toHaveBeenLastCalledWith({ kind: "assessment", id: 9, body: { is_active: true } });
    fireEvent.click(hideLecture);
    expect(h.m.useUpdateLibraryItemMutation).toHaveBeenLastCalledWith({ kind: "lecture", id: 7, body: { is_active: false } });
    fireEvent.click(screen.getByRole("button", { name: "Hide “Fixture unit one” from students" }));
    expect(h.m.useUpdateLibraryItemMutation).toHaveBeenLastCalledWith({ kind: "module", id: 5, body: { is_active: false } });
    // the switch does not select the row
    expect(within(inspector()).getByText(/Select a unit or an item/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /from students$|to students$/ })).toHaveLength(5);
  });

  it("offers no visibility switch without the content edit permission, but still shows the badge", () => {
    renderBuilder({ perms: ["courses.view_course"] });
    expect(screen.queryAllByRole("button", { name: /from students$|to students$/ })).toHaveLength(0);
    expect(screen.getAllByText("Hidden from students").length).toBeGreaterThanOrEqual(2); // the course chip and the exam row
  });

  it("opens at the item a library “used in” link names (?item=<placement id>)", () => {
    renderBuilder({ entry: "/courses/3?item=11" });
    expect(within(inspector()).getByRole("heading", { name: "Fixture lecture A" })).toBeInTheDocument();
  });

  it("the inspector shows where the selected item is used, with open and remove-from-here", async () => {
    h.lib.useGetUsagesQuery = {
      id: 8, kind: "document", title: "Fixture file", is_active: true, count: 2, results: [
        { placement_id: 12, course: null, unit: { id: 5, title: "Fixture unit one", is_active: true }, courses: [{ id: 3, title: "Fixture course", is_active: false }],
          path: ["Fixture course", "Fixture unit one"], hidden: false, hidden_by: null, can_remove: true },
        { placement_id: 40, course: { id: 9, title: "Fixture other course", is_active: true }, unit: null, courses: [{ id: 9, title: "Fixture other course", is_active: true }],
          path: ["Fixture other course"], hidden: false, hidden_by: null, can_remove: false },
      ],
    };
    renderBuilder({ perms: [...EDITOR, "courses.view_document"] });
    select("Fixture file");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Used in 2 — show where" }));
    const dialog = screen.getByRole("dialog", { name: "Where “Fixture file” is used" });
    expect(within(dialog).getByRole("link", { name: "Open “Fixture other course” in the course builder" })).toHaveAttribute("href", "/courses/9?item=40");
    expect(within(dialog).getAllByRole("button", { name: /^Remove/ })).toHaveLength(1);   // can_remove only
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove “Fixture file” from Fixture unit one" }));
    await waitFor(() => expect(h.m.useRemovePlacementMutation).toHaveBeenCalledWith(12));
  });

  it("hides “used in” for a role that cannot view that kind in the library (it would only get a 403)", () => {
    renderBuilder();   // EDITOR has courses.view_lecture but not courses.view_document
    select("Fixture file");
    expect(within(inspector()).queryByRole("button", { name: /^Used in/ })).not.toBeInTheDocument();
    select("Fixture lecture A");
    expect(within(inspector()).getByText("Used in")).toBeInTheDocument();
  });

  it("shows the students tab only with payments.view_enrollment", () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("tab", { name: "Students" }));
    expect(screen.getByText("Fixture Student")).toBeInTheDocument();
    cleanup();

    renderBuilder({ perms: EDITOR.filter((p) => p !== "payments.view_enrollment") });
    expect(screen.queryByRole("tab", { name: "Students" })).toBeNull();
  });
});
