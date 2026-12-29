import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { Course } from "@/types";

/* The redesigned course list (staff_ui_v2, design fix plan PR 4): the same list call, the same permission checks,
   and the same create / hide / delete flows as the current page. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  courses: [] as unknown[],
  total: undefined as number | undefined,
  active: 0,
  pageCalls: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  del: vi.fn(),
  delResult: undefined as unknown,
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/coursesApi", async (orig) => ({
  ...(await orig()),
  useGetCoursesPageQuery: (arg: unknown) => {
    h.pageCalls.push(arg);
    return { data: { count: h.total ?? h.courses.length, next: null, previous: null, results: h.courses, active: h.active, page: (arg as { page: number }).page }, isLoading: false, isError: false };
  },
  useGetCoursesQuery: () => ({ data: h.courses }),
  useCreateCourseMutation: () => [async (a: unknown) => { h.create(a); return { data: { id: 77 } }; }, { isLoading: false }],
  useUpdateCourseMutation: () => [(a: unknown) => { h.update(a); return { unwrap: () => Promise.resolve() }; }, { isLoading: false }],
  useDeleteCourseMutation: () => [(a: unknown) => ({ unwrap: () => { h.del(a); return h.delResult ? Promise.reject(h.delResult) : Promise.resolve(); } }), { isLoading: false }],
}));
vi.mock("react-redux", async (orig) => ({ ...(await orig()), useDispatch: () => vi.fn() }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

import { CoursesPage } from "../CoursesPage";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";

const course = (id: number, extra: Partial<Course> = {}): Course => ({
  id, title: `Fixture course ${id}`, description: "Fixture description", thumbnail: null, price: "0.00", is_active: true,
  is_for_all_systems: true, education_systems: [], order: id, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  module_count: 3, enrollment_count: 0, ...extra,
});
const ALL = ["add", "change", "delete", "view"].map((a) => `courses.${a}_course`);
const me = (permissions: string[]): StaffMe => ({ id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

afterEach(() => { cleanup(); h.pageCalls = []; h.total = undefined; h.create.mockReset(); h.update.mockReset(); h.del.mockReset(); h.delResult = undefined; });

function renderList({ version = "v2", permissions = ALL, courses = [course(1, { price: "450.00", enrollment_count: 6 }), course(2, { is_active: false })], active = 1 }:
  { version?: UiVersion; permissions?: string[]; courses?: Course[]; active?: number } = {}) {
  h.me = me(permissions);
  h.courses = courses;
  h.active = active;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={["/courses"]}>
        <Routes>
          <Route path="/courses" element={<CoursesPage />} />
          <Route path="/courses/:id" element={<p>builder page</p>} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </StaffUiContext.Provider>,
  );
}
const cardOf = (title: string) => screen.getByText(title).closest("li") as HTMLElement;

describe("courses: the staff_ui_v2 switch", () => {
  it("v1 draws the current page; v2 the redesigned one; the same first list call", () => {
    const v1 = renderList({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    const first = h.pageCalls[0];
    cleanup(); h.pageCalls = [];
    const v2 = renderList();
    expect(v2.container.querySelector(".staff-v2 [data-screen='courses-v2']")).not.toBeNull();
    expect(h.pageCalls[0]).toEqual(first);
    expect(first).toEqual({ page: 1, search: undefined });
  });
});

describe("courses v2", () => {
  it("headline numbers from the list answer: all, published (active), hidden", () => {
    renderList({ courses: [course(1), course(2), course(3, { is_active: false })], active: 2 });
    const tile = (label: string) => screen.getAllByText(label).map((el) => el.closest("[data-tile]")).find(Boolean) as HTMLElement;
    expect(tile("All courses")).toHaveTextContent("3");
    expect(tile("Published")).toHaveTextContent("2");
    expect(tile("Hidden")).toHaveTextContent("1");
  });

  it("each card: status, price or free, modules, enrolled, and a link to the course builder", () => {
    renderList();
    const paid = cardOf("Fixture course 1");
    expect(within(paid).getByText("Published")).toBeInTheDocument();
    expect(within(paid).getByText("EGP 450")).toBeInTheDocument();
    expect(within(paid).getByText("3 modules")).toBeInTheDocument();
    expect(within(paid).getByText("6 enrolled")).toBeInTheDocument();
    expect(within(paid).getByRole("link", { name: "Edit course" })).toHaveAttribute("href", "/courses/1");
    const hidden = cardOf("Fixture course 2");
    expect(within(hidden).getByText("Hidden")).toBeInTheDocument();
    expect(within(hidden).getByText("Free")).toBeInTheDocument();
    expect(within(hidden).queryByText(/enrolled/)).toBeNull();
  });

  it("search goes to the same list call", () => {
    renderList();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search courses" }), { target: { value: " gram " } });
    expect(h.pageCalls.at(-1)).toEqual({ page: 1, search: "gram" });
  });

  it("the same permissions: no add / change / delete without them", () => {
    renderList({ permissions: ["courses.view_course"] });
    expect(screen.queryByRole("button", { name: /New course/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Hide the course/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete course" })).toBeNull();
    expect(within(cardOf("Fixture course 1")).getByRole("link", { name: "Edit course" })).toBeInTheDocument();
  });

  it("hide / show calls the same update", () => {
    renderList();
    fireEvent.click(within(cardOf("Fixture course 1")).getByRole("button", { name: "Hide the course from students" }));
    expect(h.update).toHaveBeenCalledWith({ id: 1, is_active: false });
    fireEvent.click(within(cardOf("Fixture course 2")).getByRole("button", { name: "Show the course to students" }));
    expect(h.update).toHaveBeenCalledWith({ id: 2, is_active: true });
  });

  it("delete: blocked for a course with enrolled students, with hide instead", async () => {
    renderList();
    fireEvent.click(within(cardOf("Fixture course 1")).getByRole("button", { name: "Delete course" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("can't be deleted");
    expect(dialog).toHaveTextContent("6 students are enrolled");
    expect(within(dialog).queryByRole("button", { name: /^Delete$/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /Hide course instead/ }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith({ id: 1, is_active: false }));
    expect(h.del).not.toHaveBeenCalled();
  });

  it("delete: confirmed for a course with none; a server 409 turns the dialog into the blocked one", async () => {
    renderList();
    fireEvent.click(within(cardOf("Fixture course 2")).getByRole("button", { name: "Delete course" }));
    h.delResult = { status: 409, data: { code: "course_has_enrollments", enrollment_count: 2 } };
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Delete$/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("2 students are enrolled"));
    expect(h.del).toHaveBeenCalledWith(2);
  });

  it("create: the same call (order = number of courses) and opens the new course", async () => {
    renderList({ permissions: [...ALL, "courses.publish_course"] });
    fireEvent.click(screen.getByRole("button", { name: /New course/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Grammar Essentials"), { target: { value: "Fixture new" } });
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "-1" } });
    expect(within(dialog).getByRole("button", { name: /Create & Open/ })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "150" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Create & Open/ }));
    await waitFor(() => expect(screen.getByText("builder page")).toBeInTheDocument());
    expect(h.create).toHaveBeenCalledWith({ title: "Fixture new", description: "", price: "150.00", is_active: true, order: 2 });
  });

  it("create without the publish permission: the course is created hidden", async () => {
    renderList();
    fireEvent.click(screen.getByRole("button", { name: /New course/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Grammar Essentials"), { target: { value: "Fixture new" } });
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "-1" } });
    expect(within(dialog).getByRole("button", { name: /Create & Open/ })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "150" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Create & Open/ }));
    await waitFor(() => expect(screen.getByText("builder page")).toBeInTheDocument());
    expect(h.create).toHaveBeenCalledWith({ title: "Fixture new", description: "", price: "150.00", is_active: false, order: 2 });
  });

  it("empty and no-match states", () => {
    renderList({ courses: [], active: 0 });
    expect(screen.getByText("No courses yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create First Course/ })).toBeInTheDocument();
    cleanup();
    renderList({ courses: [], active: 0 });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search courses" }), { target: { value: "zzz" } });
    expect(screen.getByText("No courses match your search")).toBeInTheDocument();
  });
});

describe("the same checks, permissions and calls as the current page (CoursesPage.tsx)", () => {
  const SOURCES = Object.fromEntries(Object.entries(import.meta.glob(["../CoursesPage.tsx", "./CoursesListV2.tsx"], {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>));
  const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const perms = (c: string) => [...new Set([...strip(c).matchAll(/\bcan\("([^"]+)"\)/g)].map((m) => m[1]))].sort();
  const hooks = (c: string) => [...new Set([...strip(c).matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]))].sort();
  const v1 = SOURCES["../CoursesPage.tsx"];
  const v2 = SOURCES["./CoursesListV2.tsx"];

  it("permissions", () => {
    // v2 also asks for publish_course: without it the server refuses a new course that is already published.
    expect(perms(v2)).toEqual([...perms(v1), "courses.publish_course"]);
    expect(perms(v1)).toEqual(["courses.add_course", "courses.change_course", "courses.delete_course"]);
  });
  it("API hooks", () => {
    expect(hooks(v2)).toEqual(hooks(v1));
  });
});

describe("courses v2: server pagination (demo feedback G)", () => {
  it("page 2 in the URL; a search goes back to page 1", () => {
    h.total = 45;
    renderList();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(pageOf(h.pageCalls.at(-1))).toBe(2);
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search courses" }), { target: { value: "gram" } });
    expect(pageOf(h.pageCalls.at(-1))).toBe(1);
    expect(currentSearch().get("page")).toBeNull();
  });
});
