import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { CourseBuilderPage } from "./CourseBuilderPage";

/* The course builder's ways into the lecture studio ("Open in studio" on a lecture row and in the Edit lecture
   window). They follow the studio's own rule: lecture_studio on, the library area, and courses.view_lecture. */
const h = vi.hoisted(() => ({
  features: [] as string[],
  me: undefined as unknown,
  data: {
    useGetCourseTreeQuery: { items: [{ placement_id: 11, kind: "lecture", order: 0, children: [], item: { id: 7, title: "Present perfect", is_active: true } }] },
    useGetLibraryItemQuery: { id: 7, title: "Present perfect", description: "", is_active: true, can_edit: true, usage_count: 1, video_source: "EXTERNAL", video_url: "https://example.test/v" },
  } as Record<string, unknown>,
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.data));
vi.mock("@/services/coursesApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));
vi.mock("@/services/settingsApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const ALL_FLAGS = ["lecture_studio", "lecture_chapters", "interactive_questions"];
const COURSE_STAFF = ["courses.view_course", "courses.change_course", "courses.change_contentplacement", "courses.change_lecture"];
const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

afterEach(() => { cleanup(); h.features = []; h.me = undefined; });

function renderBuilder(features: string[], me: StaffMe) {
  h.features = features;
  h.me = me;
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/courses/3"]}>
        <Routes><Route path="/courses/:courseId" element={<CourseBuilderPage />} /></Routes>
      </MemoryRouter>
    </Provider>,
  );
}

const lectureRow = () => screen.getByText("Present perfect").closest("div")!;
const rowStudioLink = () => within(lectureRow()).queryByRole("link", { name: "Open in studio" });
function openEditDialog() {
  fireEvent.click(within(lectureRow()).getByRole("button", { name: "Edit" }));
  return screen.getByRole("dialog");
}

describe("course builder: Open in studio", () => {
  it("is absent from the lecture row and the Edit lecture window while lecture_studio is off", () => {
    const me = staff([...COURSE_STAFF, "courses.view_lecture"]);
    // control: the same user and page with the flag on shows both entry points
    renderBuilder(ALL_FLAGS, me);
    expect(rowStudioLink()).not.toBeNull();
    expect(within(openEditDialog()).queryByRole("link", { name: "Open in studio" })).not.toBeNull();
    cleanup();

    // the other two interactive flags on, lecture_studio off
    renderBuilder(["lecture_chapters", "interactive_questions"], me);
    expect(rowStudioLink()).toBeNull();
    expect(within(openEditDialog()).queryByRole("link", { name: "Open in studio" })).toBeNull();
  });

  it("follows the studio's own permission (courses.view_lecture) while lecture_studio is on", () => {
    renderBuilder(ALL_FLAGS, staff(COURSE_STAFF)); // may build the course, may not read lectures
    expect(rowStudioLink()).toBeNull();
    expect(within(openEditDialog()).queryByRole("link", { name: "Open in studio" })).toBeNull();
    cleanup();

    renderBuilder(ALL_FLAGS, staff([...COURSE_STAFF, "courses.view_lecture"]));
    expect(rowStudioLink()).not.toBeNull();
  });

  it("links to /studio/lectures/<id> from the row and from the Edit lecture window", () => {
    renderBuilder(ALL_FLAGS, staff([...COURSE_STAFF, "courses.view_lecture"]));
    expect(rowStudioLink()).toHaveAttribute("href", "/studio/lectures/7");
    expect(within(openEditDialog()).getByRole("link", { name: "Open in studio" })).toHaveAttribute("href", "/studio/lectures/7");
  });
});
