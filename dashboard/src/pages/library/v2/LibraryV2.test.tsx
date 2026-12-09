import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { LibraryItem } from "@/types/library";

/* The redesigned library (staff_ui_v2): the same tabs, actions and studio gates under the same permission and
   feature checks, the same list call, and the same delete / duplicate / edit flows. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  features: [] as string[],
  items: [] as unknown[],
  total: undefined as number | undefined,
  listCalls: [] as unknown[],
  del: vi.fn(),
  dup: vi.fn(),
  confirm: vi.fn(async () => true),
}));
// the paused banner reads the store and features-state; this shell is drawn without a store: not paused here
vi.mock("@/components/SuspendedBanner", () => ({ SuspendedBanner: () => null, ReadOnlyScope: ({ children }: { children: unknown }) => children }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig()), useFeature: (k: string) => h.features.includes(k) }));
vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig()),
  useListLibraryQuery: (arg: unknown) => {
    h.listCalls.push(arg);
    return { data: { count: h.total ?? h.items.length, next: null, previous: null, page: (arg as { page?: number }).page, results: h.items }, isLoading: false, isError: false };
  },
  useDeleteLibraryItemMutation: () => [(a: unknown) => ({ unwrap: () => { h.del(a); return Promise.resolve(); } })],
  useDuplicateLibraryItemMutation: () => [(a: unknown) => ({ unwrap: () => { h.dup(a); return Promise.resolve(); } })],
  useLazyGetReferencesQuery: () => [() => ({ unwrap: () => Promise.resolve({ courses: [], modules: [] }) })],
  useGetUsagesQuery: () => ({ data: undefined, isLoading: true, isError: false }),
  useRemovePlacementMutation: () => [vi.fn()],
  useCreateLibraryItemMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateLibraryItemMutation: () => [vi.fn(), { isLoading: false }],
}));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => h.confirm }));
vi.mock("react-redux", async (orig) => ({ ...(await orig()), useDispatch: () => vi.fn() }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/layout/v2/StaffSideNav", () => ({ StaffSideNav: () => <nav data-testid="staff-side-nav" /> }));

import { LibraryPage } from "../LibraryPage";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";
import { StaffShell } from "@/components/layout/v2/StaffShell";
import { Z } from "@/lib/layers";

const lecture = (id: number, extra: Partial<LibraryItem> = {}) => ({
  id, title: `Fixture lecture ${id}`, description: "", is_active: true, usage_count: 2, can_edit: true, created_by_phone: null,
  updated_at: "2026-01-15T09:00:00Z", video_source: "UPLOAD", video_provider: "", video_url: "", video_file_url: null,
  duration: 12, duration_seconds: 720, metadata_status: "DONE", ...extra,
}) as LibraryItem;

const ALL = ["coursemodule", "lecture", "document", "assessment"].flatMap((m) => ["view", "add", "change", "delete"].map((a) => `courses.${a}_${m}`));
const me = (permissions: string[]): StaffMe => ({ id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });

afterEach(() => { cleanup(); h.listCalls = []; h.total = undefined; h.del.mockReset(); h.dup.mockReset(); h.features = []; });

function renderLibrary({ version = "v2", permissions = ALL, items = [lecture(1), lecture(2, { can_edit: false, is_active: false })] }:
  { version?: UiVersion; permissions?: string[]; items?: unknown[] } = {}) {
  h.me = me(permissions);
  h.items = items;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter><LibraryPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

const rowOf = (title: string) => screen.getByText(title).closest("tr") as HTMLElement;

describe("library: the staff_ui_v2 switch", () => {
  it("v1 draws the current page, v2 the redesigned one, with the same first list call", () => {
    const v1 = renderLibrary({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    const first = h.listCalls[0];
    cleanup(); h.listCalls = [];
    const v2 = renderLibrary();
    expect(v2.container.querySelector(".staff-v2 [data-screen='library-v2']")).not.toBeNull();
    expect(h.listCalls[0]).toEqual(first);
    expect(h.listCalls[0]).toEqual({ kind: "lecture", search: "", page: 1 });
  });

  it("loading: neither screen and no list call", () => {
    const { container } = renderLibrary({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(h.listCalls).toHaveLength(0);
  });
});

describe("library v2", () => {
  it("shows a kind tab only for kinds the staff member may view", () => {
    renderLibrary({ permissions: ["courses.view_document", "courses.view_assessment"] });
    const tabs = screen.getAllByRole("tab").map((x) => x.textContent);
    expect(tabs).toEqual(["Documents", "Assessments"]);
    expect(h.listCalls[0]).toMatchObject({ kind: "document" });
  });

  it("actions follow the same permissions; edit and delete are disabled when the item is not editable", () => {
    renderLibrary({ permissions: ["courses.view_lecture", "courses.change_lecture"] });
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    expect(within(rowOf("Fixture lecture 1")).queryByRole("button", { name: "Duplicate" })).toBeNull();
    expect(within(rowOf("Fixture lecture 1")).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(rowOf("Fixture lecture 2")).getByRole("button", { name: "Edit" })).toBeDisabled();
    expect(within(rowOf("Fixture lecture 2")).getByText("inactive")).toBeInTheDocument();
  });

  it("studio links only with the lecture_studio feature", () => {
    renderLibrary();
    expect(screen.queryAllByRole("link", { name: /studio/i })).toHaveLength(0);
    cleanup();
    h.features = ["lecture_studio"];
    renderLibrary();
    expect(within(rowOf("Fixture lecture 1")).getByRole("link", { name: /studio/i })).toHaveAttribute("href", "/studio/lectures/1");
    expect(screen.getByRole("link", { name: /new in studio/i })).toHaveAttribute("href", "/studio/lectures/new");
  });

  it("search and tabs drive the same list call, back to page 1", () => {
    renderLibrary();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "tense" } });
    expect(h.listCalls.at(-1)).toEqual({ kind: "lecture", search: "tense", page: 1 });
    fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
    expect(h.listCalls.at(-1)).toEqual({ kind: "document", search: "tense", page: 1 });
  });

  it("duplicate and delete go through the same confirm and requests", async () => {
    renderLibrary();
    fireEvent.click(within(rowOf("Fixture lecture 1")).getByRole("button", { name: "Duplicate" }));
    await vi.waitFor(() => expect(h.dup).toHaveBeenCalledWith({ kind: "lecture", id: 1 }));
    fireEvent.click(within(rowOf("Fixture lecture 1")).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(h.del).toHaveBeenCalledWith({ kind: "lecture", id: 1 }));
    expect(h.confirm).toHaveBeenCalledTimes(2);
  });

  it("New opens the current create dialog", () => {
    renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getByText("New lecture")).toBeInTheDocument();
  });

  it("an empty list says so inside the table", () => {
    renderLibrary({ items: [] });
    expect(screen.getByRole("table")).toHaveTextContent("Nothing here yet.");
  });
});

describe("library v2 in the v2 shell: the New dialog follows the theme (demo case 9)", () => {
  it.each(["light", "dark"] as const)("%s: New opens the reused EditDialog in the overlay layer, on the bridge", (theme) => {
    h.me = me(ALL);
    h.items = [lecture(1)];
    render(
      <StaffUiContext.Provider value={{ version: "v2", theme, toggleTheme: () => {} }}>
        <MemoryRouter><Routes><Route element={<StaffShell />}><Route index element={<LibraryPage />} /></Route></Routes></MemoryRouter>
      </StaffUiContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^New$/ }));
    const backdrop = screen.getByRole("dialog");
    expect(backdrop).toHaveTextContent("New lecture");
    const layer = backdrop.closest("[data-overlay-layer]") as HTMLElement;
    expect(layer).not.toBeNull();
    expect(layer).toHaveClass("staff-legacy-bridge");
    expect(layer.closest(".staff-v2")).toHaveAttribute("data-staff-theme", theme);
    expect(backdrop.closest("main")).toBeNull();
    expect(backdrop).toHaveClass(Z.modal);
  });
});

describe("library v2: server pagination (demo feedback G)", () => {
  it("the pager asks for page 2 (kept in the URL); a search or another tab goes back to page 1", () => {
    h.total = 45;
    renderLibrary();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(h.listCalls.at(-1)).toEqual({ kind: "lecture", search: "", page: 2 });
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "tense" } });
    expect(pageOf(h.listCalls.at(-1))).toBe(1);
    nextPage();
    fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
    expect(h.listCalls.at(-1)).toEqual({ kind: "document", search: "tense", page: 1 });
    expect(currentSearch().get("page")).toBeNull();
  });
});
