import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type StaffTheme, type UiVersion } from "@/lib/uiVersion";
import type { OverviewData } from "@/services/reportsApi";
import { OverviewPage } from "../OverviewPage";

/* The redesigned staff home (staff_ui_v2): the same overview call as the current page, each block only when the
   server sent its key (the server sends a key only for a role that may see it), and the same links behind the
   same area checks. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  overview: undefined as unknown,
  me: undefined as unknown,
  overviewCalls: [] as unknown[][],
}));
vi.mock("@/services/reportsApi", async (orig) => ({
  ...(await orig()),
  useGetOverviewQuery: (...args: unknown[]) => {
    h.overviewCalls.push(args);
    return { data: h.overview, isLoading: false, isError: false };
  },
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/charts/charts", async (orig) => ({ ...(await orig()), TrendChart: () => <div data-testid="v1-trend" /> }));

const NOW = new Date().toISOString();
const trend = Array.from({ length: 14 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, active_students: 10 + i }));

/** What the endpoint answers an owner (every block). */
const FULL: OverviewData = {
  attention: {
    pending_students: { count: 4, items: [{ user_id: 11, name: "Fixture Pending One", track: "SCHOOL", since: NOW }] },
    pending_grading: { count: 2, oldest_days: 3, items: [{ attempt_id: 31, user_id: 12, title: "Fixture Quiz", name: "Fixture Grader", since: NOW }] },
    pending_orders: { count: 3, amount: 450, oldest: NOW, with_proof: 2 },
    at_risk: { count: 5, items: [{ user_id: 13, name: "Fixture At Risk", reasons: ["inactive"] }] },
    violations: { count: 0, download_attempts: 0, students: 0 },
  },
  today: { active_students: 41, online_now: 6, lectures_started: 17, exam_submissions: 8, new_students: 3, revenue_month: 15600, paid_orders_month: 12 },
  trend,
  feed: [
    { type: "registered", at: NOW, user_id: 14, name: "Fixture New Student" },
    { type: "order_pending", at: NOW, user_id: 15, name: "Fixture Buyer", amount: 300, reference: "FIX-1" },
    { type: "exam_submitted", at: NOW, user_id: 12, name: "Fixture Grader", title: "Fixture Quiz", pct: 72, attempt_id: 31, pending: true },
  ],
};

/** What it answers a teacher with courses and grading only (no students, orders or tracking). */
const TEACHER: OverviewData = {
  attention: {
    pending_grading: { count: 1, oldest_days: null, items: [{ attempt_id: 32, user_id: 16, title: "Fixture Quiz", name: null, since: NOW }] },
    at_risk: { count: 0, items: [] },
  },
  today: { lectures_started: 4, exam_submissions: 2 },
  feed: [{ type: "exam_submitted", at: NOW, user_id: 16, name: null, title: "Fixture Quiz", pct: 90, attempt_id: 32, pending: false }],
};

const OWNER: StaffMe = { id: 1, full_name: "Fixture Owner", is_superuser: true, can_manage_staff: true, roles: ["Owner"], permissions: [] };
const TEACHER_ME: StaffMe = {
  id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"],
  permissions: ["courses.view_course", "courses.view_assessmentattempt"],
};

afterEach(() => { cleanup(); h.overview = undefined; h.me = undefined; h.overviewCalls = []; });

function renderHome({ version = "v2", data = FULL, me = OWNER, theme = "light", toggleTheme = () => {} }:
  { version?: UiVersion; data?: OverviewData; me?: StaffMe; theme?: StaffTheme; toggleTheme?: () => void } = {}) {
  h.overview = data;
  h.me = me;
  return render(
    <StaffUiContext.Provider value={{ version, theme, toggleTheme }}>
      <MemoryRouter initialEntries={["/"]}><OverviewPage /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

const block = (name: string) => document.querySelector(`[data-block="${name}"]`) as HTMLElement | null;
const hrefs = (el: HTMLElement) => within(el).queryAllByRole("link").map((a) => a.getAttribute("href"));

describe("staff home: the staff_ui_v2 switch", () => {
  it("draws the current page for v1 and the redesigned one for v2, with the same overview call", () => {
    const v1 = renderHome({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    expect(screen.getByText("Needs your attention")).toBeInTheDocument();
    expect(screen.getByTestId("v1-trend")).toBeInTheDocument();
    const v1Calls = [...h.overviewCalls];
    cleanup();
    h.overviewCalls = [];

    const v2 = renderHome({ version: "v2" });
    expect(v2.container.querySelector(".staff-v2 [data-screen='staff-home-v2']")).not.toBeNull();
    expect(screen.queryByText("Needs your attention")).toBeNull();
    expect(h.overviewCalls[0]).toEqual(v1Calls[0]);
    expect(h.overviewCalls[0]).toEqual([undefined, { pollingInterval: 120_000 }]);
  });

  it("waits for the config: neither screen (and no overview call) while the version is loading", () => {
    const { container } = renderHome({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(container.querySelector(".staff-v2")).toBeNull();
    expect(screen.queryByText("Needs your attention")).toBeNull();
    expect(h.overviewCalls).toHaveLength(0);
  });
});

describe("staff home v2: blocks for an owner (every key sent)", () => {
  it("greets the staff member and keeps the current shortcuts", () => {
    renderHome();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Fixture Owner");
    const nav = screen.getByRole("navigation", { name: "Shortcuts" });
    expect(hrefs(nav)).toEqual(["/courses", "/students", "/exams", "/reports"]);
  });

  it("shows today's numbers, one tile per key", () => {
    renderHome();
    const today = block("today")!;
    expect([...today.querySelectorAll("[data-tile]")].map((x) => x.getAttribute("data-tile")))
      .toEqual(["active_students", "online_now", "new_students", "exam_submissions", "lectures_started"]);
    expect(within(today).getByText("41")).toBeInTheDocument();
  });

  it("keeps every order figure in the sales block, and only there", () => {
    renderHome();
    const sales = block("sales")!;
    expect(within(sales).getByText("15,600")).toBeInTheDocument();
    expect(within(sales).getByText("12 paid orders this month")).toBeInTheDocument();
    expect(within(sales).getByText("Orders to activate")).toBeInTheDocument();
    expect(within(sales).getByText("2 payment proofs to review · 450 EGP waiting")).toBeInTheDocument();
    expect(hrefs(sales)).toEqual(["/orders"]);
    for (const other of ["today", "needs-action", "trend"]) {
      const el = block(other)!;
      expect(within(el).queryByText(/order|Revenue/i)).toBeNull();
    }
  });

  it("lists what needs action with the current page's links, and the clear kinds as all clear", () => {
    renderHome();
    const na = block("needs-action")!;
    expect([...na.querySelectorAll("[data-row]")].map((x) => x.getAttribute("data-row"))).toEqual(["grading", "approvals", "risk"]);
    expect(hrefs(na)).toEqual([
      "/exams/review/12?attempt=31", "/exams/review",
      "/students/11/profile", "/students",
      "/students/13/profile", "/reports",
    ]);
    expect(within(na).getByText("oldest waiting 3 days")).toBeInTheDocument();
    expect(within(na).getByText("Rule violations (7 days)")).toBeInTheDocument(); // count 0: in the all-clear line
    expect(within(na).getByText("11 items waiting for someone on the team")).toBeInTheDocument();
  });

  it("draws the 14-day trend with the reports link, and the feed with profile links", () => {
    renderHome();
    const tr = block("trend")!;
    expect(within(tr).getByRole("img")).toHaveAccessibleName(/Active students — last 14 days: 231 in total/);
    expect(hrefs(tr)).toEqual(["/reports"]);
    const feed = block("feed")!;
    expect(hrefs(feed)).toEqual(["/behavior", "/students/14/profile", "/students/15/profile", "/students/12/profile"]);
    expect(within(feed).getByText("needs grading")).toBeInTheDocument();
  });
});

describe("staff home v2: a teacher sees only the blocks the server sent", () => {
  it("hides sales, trend and the tiles it has no key for, and the links its areas do not allow", () => {
    renderHome({ data: TEACHER, me: TEACHER_ME });
    expect(block("sales")).toBeNull();
    expect(block("trend")).toBeNull();
    expect([...block("today")!.querySelectorAll("[data-tile]")].map((x) => x.getAttribute("data-tile")))
      .toEqual(["exam_submissions", "lectures_started"]);
    const na = block("needs-action")!;
    expect([...na.querySelectorAll("[data-row]")].map((x) => x.getAttribute("data-row"))).toEqual(["grading"]);
    expect(within(na).getByText("Students needing follow-up")).toBeInTheDocument();
    // the reports area is open to courses.view_course, studentProfile to view_assessmentattempt (lib/access.ts)
    expect(hrefs(screen.getByRole("navigation", { name: "Shortcuts" }))).toEqual(["/courses", "/exams", "/reports"]);
    const feed = block("feed")!;
    expect(hrefs(feed)).toEqual(["/students/16/profile"]); // no behavior area: no "view all"
    expect(within(feed).getByText("#16")).toBeInTheDocument();
  });

  it("shows names as plain text without the student profile area", () => {
    renderHome({ data: TEACHER, me: { ...TEACHER_ME, permissions: ["courses.view_course"] } });
    expect(hrefs(block("feed")!)).toEqual([]);
    expect(block("needs-action")!.querySelector('a[href^="/students/"]')).toBeNull();
  });

  it("shows nothing but the feed for a role the endpoint sends nothing to", () => {
    renderHome({ data: { attention: {}, today: {}, feed: [] }, me: { ...TEACHER_ME, permissions: [] } });
    for (const name of ["today", "sales", "needs-action", "trend"]) expect(block(name)).toBeNull();
    expect(within(block("feed")!).getByText("No recent activity yet.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Shortcuts" })).toBeNull();
  });
});

describe("staff home v2: light by default, dark by choice", () => {
  it("renders the chosen theme and toggles it", () => {
    const toggleTheme = vi.fn();
    const { container } = renderHome({ toggleTheme });
    expect(container.querySelector(".staff-v2")).toHaveAttribute("data-staff-theme", "light");
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    expect(toggleTheme).toHaveBeenCalledTimes(1);
    cleanup();
    const dark = renderHome({ theme: "dark" });
    expect(dark.container.querySelector(".staff-v2")).toHaveAttribute("data-staff-theme", "dark");
    expect(screen.getByRole("button", { name: "Switch to light mode" })).toBeInTheDocument();
  });
});
