import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { DashboardSearchResult } from "@/services/searchApi";
import { OverviewPage } from "../OverviewPage";
import { SEARCH_ENTRY_MS } from "./HeaderSearch";

/* The staff home header search (§23a), v2 only. The search hook is mocked: these tests check what the box asks
   for (never under SEARCH_MIN_CHARS, only after the pause) and how it draws the answer (a group per section the
   server sent, none for an absent one). Made-up fixture data only. */
const h = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  fetching: false,
  error: false,
  calls: [] as { term: string; skip: boolean }[],
}));
vi.mock("@/services/searchApi", async (orig) => ({
  ...(await orig()),
  useDashboardSearchQuery: (term: string, opts?: { skip?: boolean }) => {
    const skip = !!opts?.skip;
    h.calls.push({ term, skip });
    const data = skip ? undefined : (h.answers[term] as DashboardSearchResult | undefined);
    return { currentData: data, data, isFetching: !skip && h.fetching, isError: !skip && h.error };
  },
}));
vi.mock("@/services/reportsApi", async (orig) => ({
  ...(await orig()),
  useGetOverviewQuery: () => ({ data: { attention: {}, today: {}, feed: [] }, isLoading: false, isError: false }),
}));
const OWNER: StaffMe = { id: 1, full_name: "Fixture Owner", is_superuser: true, can_manage_staff: true, roles: ["Owner"], permissions: [] };
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: OWNER, isLoading: false }) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/charts/charts", async (orig) => ({ ...(await orig()), TrendChart: () => <div /> }));

const ALL: DashboardSearchResult = {
  q: "fix",
  students: { count: 7, items: [
    { id: 11, profile_id: 101, track: "SCHOOL", title: "Fixture Student One", subtitle: "01000000001", path: "/students/11/profile" },
    { id: 12, profile_id: 102, track: "IG", title: "Fixture Student Two", subtitle: "01000000002", path: "/students/12/profile" },
  ] },
  courses: { count: 1, items: [
    { id: 5, title: "Fixture Course A", subtitle: null, is_active: true, enrollment_count: 40, path: "/courses/5" },
  ] },
  orders: { count: 1, items: [
    { id: 9, title: "FIX-0009", subtitle: "Fixture Buyer · 01000000003", status: "PENDING", status_display: "Pending",
      total_amount: 300, created_at: "2026-01-01T10:00:00Z", path: "/orders" },
  ] },
};

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname}</output>;
}

function renderHome(version: UiVersion = "v2") {
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={["/"]}><OverviewPage /><Where /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

const box = () => screen.getByRole("combobox");
const popup = () => document.querySelector("[data-search-popup]") as HTMLElement;
const sentTerms = () => h.calls.filter((c) => !c.skip).map((c) => c.term);

/** Types `value` and lets the pause pass. */
function type(value: string) {
  fireEvent.change(box(), { target: { value } });
  act(() => { vi.advanceTimersByTime(SEARCH_ENTRY_MS); });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.answers = {};
  h.fetching = false;
  h.error = false;
  h.calls = [];
});

describe("staff home header search: where it is", () => {
  it("is in the v2 staff home header, a combobox with a listbox popup", () => {
    renderHome();
    const input = screen.getByRole("combobox", { name: "Search students, courses and orders" });
    expect(input.closest("header")).not.toBeNull();
    expect(input).toHaveAttribute("placeholder", "Student, course, order…");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(document.getElementById(input.getAttribute("aria-controls")!)).toHaveAttribute("role", "listbox");
  });

  it("v1 (staff_ui_v2 off): no search box and no search call", () => {
    renderHome("v1");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(document.querySelector("[data-header-search]")).toBeNull();
    expect(h.calls).toHaveLength(0);
  });
});

describe("staff home header search: when it asks", () => {
  it("never asks under SEARCH_MIN_CHARS characters (spaces trimmed)", () => {
    renderHome();
    type("a");
    type("  b ");
    expect(sentTerms()).toEqual([]);
    expect(box()).toHaveAttribute("aria-expanded", "false");
  });

  it("waits for the pause: the keys typed in between are never sent", () => {
    renderHome();
    fireEvent.change(box(), { target: { value: "fi" } });
    act(() => { vi.advanceTimersByTime(SEARCH_ENTRY_MS - 50); });
    fireEvent.change(box(), { target: { value: "fix" } });
    act(() => { vi.advanceTimersByTime(SEARCH_ENTRY_MS - 50); });
    expect(sentTerms()).toEqual([]);
    expect(within(popup()).getByText("Searching…")).toBeInTheDocument(); // loading while the pause runs
    act(() => { vi.advanceTimersByTime(50); });
    expect([...new Set(sentTerms())]).toEqual(["fix"]);
  });

  it("shows the loading state while the answer is on its way", () => {
    h.fetching = true;
    renderHome();
    type("fix");
    expect(popup()).toHaveAttribute("aria-busy", "true");
    expect(popup().querySelector('[data-search-state="loading"]')).not.toBeNull();
  });
});

describe("staff home header search: what it draws", () => {
  it("one group per section in the answer, with its count, each row a link to the item's path", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    expect(box()).toHaveAttribute("aria-expanded", "true");
    const groups = [...popup().querySelectorAll("[data-search-section]")];
    expect(groups.map((g) => g.getAttribute("data-search-section"))).toEqual(["students", "courses", "orders"]);
    expect(groups.map((g) => g.querySelector("[data-search-count]")!.textContent)).toEqual(["7 results", "1 result", "1 result"]);
    for (const g of groups) expect(g).toHaveAccessibleName(new RegExp(g.getAttribute("data-search-section")!, "i"));
    const options = within(popup()).getAllByRole("option");
    expect(options.map((o) => o.getAttribute("href"))).toEqual(["/students/11/profile", "/students/12/profile", "/courses/5", "/orders"]);
    expect(options[2]).toHaveTextContent("Active · 40 students"); // the course line is worded from its fields
    expect(options[3]).toHaveTextContent("Fixture Buyer · 01000000003");
    expect(options[3]).toHaveTextContent("To activate");
  });

  it("no group for a section the answer leaves out (no access)", () => {
    h.answers.fix = { q: "fix", courses: ALL.courses };
    renderHome();
    type("fix");
    expect([...popup().querySelectorAll("[data-search-section]")].map((g) => g.getAttribute("data-search-section"))).toEqual(["courses"]);
    expect(within(popup()).queryByText("Students")).toBeNull();
    expect(within(popup()).queryByText("Orders")).toBeNull();
  });

  it("the empty state when every section sent is empty, or none was sent", () => {
    h.answers.zzz = { q: "zzz", students: { count: 0, items: [] }, courses: { count: 0, items: [] } };
    h.answers.none = { q: "none" };
    renderHome();
    type("zzz");
    expect(within(popup()).getByText("No results")).toBeInTheDocument();
    expect(popup().querySelector("[data-search-section]")).toBeNull();
    type("none");
    expect(within(popup()).getByText("No results")).toBeInTheDocument();
  });

  it("says so when the search fails", () => {
    h.error = true;
    renderHome();
    type("fix");
    expect(popup().querySelector('[data-search-state="error"]')).not.toBeNull();
  });
});

describe("staff home header search: keyboard", () => {
  it("ArrowDown / ArrowUp move the active option across the groups and wrap around", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    const input = box();
    const active = () => document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.getAttribute("href");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(active()).toBe("/students/11/profile");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(active()).toBe("/courses/5");
    expect(within(popup()).getAllByRole("option").map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true", "false"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(active()).toBe("/students/11/profile"); // wrapped
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(active()).toBe("/orders");
  });

  it("Enter opens the active option's path and closes the popup", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(screen.getByTestId("where")).toHaveTextContent("/students/12/profile");
    expect(box()).toHaveAttribute("aria-expanded", "false");
  });

  it("Enter with no active option goes nowhere", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  it("Escape closes the popup; ArrowDown opens it again", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(box()).toHaveAttribute("aria-expanded", "false");
    expect(popup()).not.toBeVisible();
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box()).toHaveAttribute("aria-expanded", "true");
  });

  it("a real mouse sequence (mousedown, the box's blur, then click) still opens the row's path", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    const row = within(popup()).getAllByRole("option")[2];
    const down = fireEvent.mouseDown(row);
    expect(down).toBe(false); // default prevented: the box keeps focus
    fireEvent.mouseDown(popup()); // a mousedown on the popup itself (padding, header, scrollbar) keeps it open too
    expect(popup()).toBeVisible();
    fireEvent.click(row);
    expect(screen.getByTestId("where")).toHaveTextContent("/courses/5");
  });

  it("a row whose path is not an in-app path is never shown", () => {
    h.answers.fix = { ...ALL, courses: { count: 2, items: [
      { ...ALL.courses!.items[0], id: 91, path: "//evil.example/x" },
      { ...ALL.courses!.items[0], id: 92, path: "https://evil.example/x" },
    ] } };
    renderHome();
    type("fix");
    expect(within(popup()).queryAllByRole("option").map((o) => o.getAttribute("href"))).not.toContain("//evil.example/x");
    expect(popup().querySelectorAll('[data-search-item="courses"]')).toHaveLength(0);
  });

  it("unmounting during the pause sends nothing", () => {
    const { unmount } = renderHome();
    fireEvent.change(box(), { target: { value: "fixture" } });
    unmount();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(sentTerms()).not.toContain("fixture");
  });

  it("a click on a row opens its path", () => {
    h.answers.fix = ALL;
    renderHome();
    type("fix");
    fireEvent.click(within(popup()).getAllByRole("option")[2]);
    expect(screen.getByTestId("where")).toHaveTextContent("/courses/5");
  });
});

describe("staff home header search: Arabic", () => {
  it("the board's placeholder and an Arabic count and empty state", async () => {
    const { default: i18n } = await import("@/i18n");
    await i18n.changeLanguage("ar");
    try {
      h.answers.fix = ALL;
      h.answers.zzz = { q: "zzz", students: { count: 0, items: [] } };
      renderHome();
      expect(box()).toHaveAttribute("placeholder", "طالب، كورس، طلب…");
      type("fix");
      expect(popup().querySelector("[data-search-count]")).toHaveTextContent("7 نتيجة");
      type("zzz");
      expect(within(popup()).getByText("لا نتائج")).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
