import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { BRAND } from "@client/brand";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type StaffTheme, type UiVersion } from "@/lib/uiVersion";
import type { OverviewData } from "@/services/reportsApi";
import { ReadOnlyContext } from "@/lib/suspension";
import { t } from "@/i18n";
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
// the header search (HeaderSearch.test.tsx) asks nothing here: no text typed
vi.mock("@/services/searchApi", async (orig) => ({ ...(await orig()), useDashboardSearchQuery: () => ({ currentData: undefined }) }));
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

function renderHome({ version = "v2", data = FULL, me = OWNER, theme = "light", toggleTheme = () => {}, paused = false }:
  { version?: UiVersion; data?: OverviewData; me?: StaffMe; theme?: StaffTheme; toggleTheme?: () => void; paused?: boolean } = {}) {
  h.overview = data;
  h.me = me;
  return render(
    <ReadOnlyContext.Provider value={paused}>
    <StaffUiContext.Provider value={{ version, theme, toggleTheme }}>
      <MemoryRouter initialEntries={["/"]}><OverviewPage /></MemoryRouter>
    </StaffUiContext.Provider>
    </ReadOnlyContext.Provider>,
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
    expect(within(sales).getByText(`2 payment proofs to review · ${BRAND.currency.code} 450 waiting`)).toBeInTheDocument();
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

  it("an order of a deleted account stays in the feed, named in the UI language and without a profile link", () => {
    renderHome({ data: { ...FULL, feed: [{ type: "order_paid", at: NOW, user_id: 77, user_erased: true, name: "حساب محذوف", amount: 250, reference: "FIX" }] } });
    const feed = block("feed")!;
    expect(hrefs(feed).filter((h) => h?.includes("/profile"))).toEqual([]);
    expect(within(feed).getByText("Deleted account")).toBeInTheDocument();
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

/* Design fix plan PR 13: the StaffHome board's KPI tiles, lecture views, completion, "new course", Latin digits. */
const series = (n: number) => Array.from({ length: 14 }, (_, i) => n + i);
const BOARD: OverviewData = {
  ...FULL,
  kpis: {
    active_students: { value: 1248, previous: 1155, series: series(60) },
    new_students: { value: 46, previous: 46, series: series(1) },
    paid_orders_month: { value: 312, previous: 0, series: series(5) },
    revenue_month: { value: 15600, previous: 16080, series: series(500) },
  },
  lecture_views: Array.from({ length: 14 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, views: 20 + i })),
  completion: [{ course_id: 5, title: "Fixture Course A", students: 40, completion_pct: 68 }, { course_id: 6, title: "Fixture Course B", students: 9, completion_pct: 22 }],
};

describe("staff home v2: board blocks from the newer overview", () => {
  it("KPI tiles with value, change vs the period before and a sparkline", () => {
    renderHome({ data: BOARD });
    const kpis = block("kpis")!;
    expect([...kpis.querySelectorAll("[data-tile]")].map((x) => x.getAttribute("data-tile")))
      .toEqual(["active_students", "new_students", "paid_orders_month", "revenue_month"]);
    const tile = (k: string) => kpis.querySelector(`[data-tile="${k}"]`) as HTMLElement;
    expect(tile("active_students")).toHaveTextContent("1,248");
    expect(tile("active_students").querySelector("[data-change]")).toHaveAttribute("data-change", "up");
    expect(tile("active_students")).toHaveTextContent("8%"); // (1248 - 1155) / 1155
    expect(tile("revenue_month").querySelector("[data-change]")).toHaveAttribute("data-change", "down");
    expect(tile("new_students").querySelector("[data-change]")).toBeNull(); // no change
    expect(tile("paid_orders_month")).toHaveTextContent("new"); // nothing before
    expect(kpis.querySelectorAll("svg polyline")).toHaveLength(4);
    expect(block("today")).toBeNull();
  });

  it("the sales card leads with the month's paid total, then the paid orders, then the orders to activate", () => {
    // owner's demo feedback C: before, with the KPI row present the card showed only the orders to activate
    renderHome({ data: BOARD });
    const sales = block("sales")!;
    expect([...sales.querySelectorAll("[data-sales]")].map((x) => x.getAttribute("data-sales"))).toEqual(["total", "orders", "pending"]);
    const total = sales.querySelector('[data-sales="total"]') as HTMLElement;
    expect(total).toHaveTextContent("Paid sales total");
    expect(total.querySelector("[data-money]")).toHaveTextContent(`${BRAND.currency.code} 15,600`);
    expect(sales.querySelector('[data-sales="orders"]')).toHaveTextContent("12 paid orders this month");
    expect(sales.querySelector('[data-sales="pending"]')).toHaveTextContent("Orders to activate");
  });

  it("every money figure shows the client's currency: its code in English, its Arabic symbol in Arabic", async () => {
    renderHome({ data: BOARD });
    const revenueTile = block("kpis")!.querySelector('[data-tile="revenue_month"]') as HTMLElement;
    expect(revenueTile.querySelector("[data-money]")).toHaveTextContent(`${BRAND.currency.code} 15,600`);
    expect(block("kpis")!.querySelector('[data-tile="paid_orders_month"] [data-money]')).toBeNull(); // a count, not money
    expect(block("sales")!.querySelector('[data-sales="pending"]')).toHaveTextContent(`${BRAND.currency.code} 450 waiting`);
    cleanup();

    const { default: i18n } = await import("@/i18n");
    await i18n.changeLanguage("ar");
    try {
      renderHome({ data: BOARD });
      const tile = block("kpis")!.querySelector('[data-tile="revenue_month"]') as HTMLElement;
      expect(tile).toHaveTextContent("إيراد الشهر");
      expect(tile.querySelector("[data-money]")).toHaveTextContent(`15,600 ${BRAND.currency.symbolAr}`);
      const sales = block("sales")!;
      expect(sales.querySelector('[data-sales="total"] [data-money]')).toHaveTextContent(`15,600 ${BRAND.currency.symbolAr}`);
      expect(sales.querySelector('[data-sales="pending"]')).toHaveTextContent(`450 ${BRAND.currency.symbolAr} بانتظار التفعيل`);
      expect(sales.textContent).not.toContain(BRAND.currency.code);
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("an order in the activity feed shows its amount once, in the same currency word as the sales block", async () => {
    // before: the feed text carried a fixed "ج.م" / "EGP" after the amount, whatever the client's currency
    renderHome();
    expect(block("feed")!.textContent).toContain(`placed an order · ${BRAND.currency.code} 300 · waiting for activation`);
    cleanup();

    const { default: i18n } = await import("@/i18n");
    await i18n.changeLanguage("ar");
    try {
      renderHome();
      const feed = block("feed")!.textContent!;
      expect(feed).toContain(`أرسل طلباً · 300 ${BRAND.currency.symbolAr} · بانتظار التفعيل`);
      expect(feed).not.toContain(BRAND.currency.code);
      expect(feed.split(BRAND.currency.symbolAr)).toHaveLength(2);
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("lecture views per day instead of the active-students trend, today in the accent colour; completion per course", () => {
    renderHome({ data: BOARD });
    expect(block("trend")).toBeNull();
    const bars = block("lecture-views")!.querySelectorAll('[role="img"] > div > div');
    expect(bars).toHaveLength(14);
    expect(bars[13].className).toContain("bg-ui-accent");
    const completion = block("completion")!;
    expect(within(completion).getAllByRole("progressbar").map((x) => x.getAttribute("aria-valuenow"))).toEqual(["68", "22"]);
  });

  it("a 'new course' link to the course list (it holds the create dialog), only with the courses area", () => {
    renderHome({ data: BOARD });
    expect(document.querySelector("[data-new-course]")).toHaveAttribute("href", "/courses");
    cleanup();
    renderHome({ data: TEACHER, me: { ...TEACHER_ME, permissions: ["courses.view_assessmentattempt"] } });
    expect(document.querySelector("[data-new-course]")).toBeNull();
  });

  it("Latin digits on this page in Arabic too", async () => {
    const { default: i18n } = await import("@/i18n");
    await i18n.changeLanguage("ar");
    try {
      renderHome({ data: BOARD });
      const text = document.querySelector('[data-screen="staff-home-v2"]')!.textContent ?? "";
      expect(text).toContain("1,248");
      expect(text).not.toMatch(/[٠-٩]/);
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});

describe("service paused: the write CTAs are disabled with the reason, reads stay", () => {
  const ctaLink = (cta: string) => screen.getAllByRole("link").find((a) => (a.getAttribute("aria-label") ?? a.textContent ?? "").startsWith(cta))!;
  it.each(["v1", "v2"] as const)("%s", (version) => {
    renderHome({ version, paused: true });
    for (const cta of [t("overview.startGrading"), t("overview.review"), t("overview.activate")]) {
      const link = ctaLink(cta);
      expect(link, cta).toHaveAttribute("aria-disabled", "true");
      expect(link).toHaveAttribute("title", t("suspension.writeDisabled"));
      expect(link).toHaveAttribute("data-write");
      // still focusable (the tooltip and the reason reach keyboard users); the click does nothing
      expect(link).not.toHaveAttribute("tabindex", "-1");
      expect(fireEvent.click(link)).toBe(false);
    }
    const follow = ctaLink(t("overview.followUp"));
    expect(follow).not.toHaveAttribute("aria-disabled");
    expect(follow).not.toHaveAttribute("data-write");
    if (version === "v2") expect(document.querySelector("[data-new-course]")).toHaveAttribute("aria-disabled", "true");
    // the grading screen still opens (read only) from the people chips: only "start grading" is a write
    const toAttempt = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/exams/review/"]')];
    expect(toAttempt.length).toBeGreaterThan(0);
    for (const a of toAttempt) expect(a).not.toHaveAttribute("aria-disabled");
  });

  it("not paused: the same CTAs are plain links", () => {
    renderHome({ version: "v2" });
    for (const cta of [t("overview.startGrading"), t("overview.review"), t("overview.activate")]) {
      const link = ctaLink(cta);
      expect(link).not.toHaveAttribute("aria-disabled");
      expect(link).not.toHaveAttribute("title");
      expect(link).toHaveAttribute("data-write");
    }
  });
});
