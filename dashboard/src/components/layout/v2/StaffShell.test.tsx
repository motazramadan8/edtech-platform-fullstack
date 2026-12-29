/** The redesigned staff shell (plan PR 15): chosen by staff_ui_v2 above the shell, the current shell unchanged
 *  otherwise; the same nav items, areas and flag as the current Sidebar; badges only from the overview counts. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { Area } from "@/lib/access";
import { AppLayout } from "../AppLayout";
import { Sidebar } from "../Sidebar";
import { NAV_COLLAPSED_KEY, navBadges } from "./nav";
import { StaffSideNav } from "./StaffSideNav";

vi.setConfig({ testTimeout: 30_000 });

const ALL_AREAS: Area[] = ["overview", "courses", "library", "questionBank", "exams", "students", "orders", "staff", "reports", "behavior", "settings"];
const h = vi.hoisted(() => ({
  features: ["exams", "online_sales", "student_tracking"] as string[],
  flags: {} as Record<string, boolean>,
  areas: [] as string[],
  overview: undefined as unknown,
  overviewArgs: [] as unknown[],
  endSession: vi.fn(async () => {}),
  featuresState: undefined as unknown,
  // GET /api/client-config/ as the signature reads it: no data and no error = not answered yet
  poweredBy: true as boolean | undefined,
  answered: true,
  failed: false,
}));
// the paused banner (SuspendedBanner) reads features-state: not paused here
vi.mock("@/services/featuresStateApi", () => ({ FEATURES_STATE_POLL_MS: 60_000, useFeaturesStateQuery: () => ({ data: h.featuresState, refetch: () => {} }) }));
vi.mock("@/services/configApi", () => ({
  useClientConfigQuery: () => ({
    data: h.answered ? { flags: h.flags, ...(h.poweredBy === undefined ? {} : { powered_by_khatwa: h.poweredBy }) } : undefined,
    isError: h.failed,
  }),
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/lib/permissions", () => ({
  usePermissions: () => ({ canArea: (a: string) => h.areas.includes(a), me: { full_name: "Staff", roles: ["Teacher"], is_superuser: false } }),
}));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({ data: { id: 1, roles: ["Teacher"], permissions: [], is_superuser: false }, error: undefined, refetch: () => {} }),
}));
vi.mock("@/services/reportsApi", async (orig) => ({
  ...(await orig()),
  useGetOverviewQuery: (...args: unknown[]) => { h.overviewArgs.push(args); return { data: h.overview }; },
}));
vi.mock("@/lib/session", () => ({ endSession: h.endSession }));

const store = () => configureStore({ reducer: { auth: () => ({ user: { phone_number: "01000000000" }, refreshToken: "r", token: "t" }) } });

function shell(version: UiVersion, theme: "light" | "dark" = "light", toggleTheme = () => {}) {
  return render(
    <Provider store={store()}>
      <StaffUiContext.Provider value={{ version, theme, toggleTheme }}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes><Route element={<AppLayout />}><Route index element={<p>page body</p>} /></Route></Routes>
        </MemoryRouter>
      </StaffUiContext.Provider>
    </Provider>,
  );
}
const hrefs = (root: Element) => [...root.querySelectorAll("a")].map((a) => a.getAttribute("href"));

beforeEach(() => {
  h.features = ["exams", "online_sales", "student_tracking"];
  h.flags = { behavior_tracking: true };
  h.areas = [...ALL_AREAS];
  h.overview = undefined;
  h.featuresState = undefined;
  h.overviewArgs = [];
  h.poweredBy = true;
  h.answered = true;
  h.failed = false;
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the shell follows staff_ui_v2", () => {
  it("v1: the current Sidebar, as today", () => {
    const { container } = shell("v1");
    expect(container.querySelector(".nav-item")).not.toBeNull();
    expect(screen.queryByTestId("staff-side-nav")).toBeNull();
    expect(screen.getByText("page body")).toBeInTheDocument();
  });

  it("v2: the redesigned side nav and the page, in one redesign scope (StaffSurfaces.test.tsx)", () => {
    const { container } = shell("v2");
    const nav = screen.getByTestId("staff-side-nav");
    expect(container.querySelector(".nav-item")).toBeNull();
    expect(nav.closest(".staff-v2")).toHaveAttribute("data-staff-theme", "light");
    const main = screen.getByText("page body").closest("main") as HTMLElement;
    expect(main.closest(".staff-v2")).toBe(nav.closest(".staff-v2"));
  });

  it("dark is the staff member's choice", () => {
    shell("v2", "dark");
    expect(screen.getByTestId("staff-side-nav").closest(".staff-v2")).toHaveAttribute("data-staff-theme", "dark");
  });

  it("loading: neither shell until the config answers", () => {
    const { container } = shell("loading");
    expect(container.querySelector(".nav-item")).toBeNull();
    expect(screen.queryByTestId("staff-side-nav")).toBeNull();
    expect(screen.queryByText("page body")).toBeNull();
  });
});

describe("the same items, areas and flag as the current Sidebar", () => {
  const cases: [string, string[], boolean][] = [
    ["every area, behaviour on", ALL_AREAS, true],
    ["every area, behaviour off", ALL_AREAS, false],
    ["a teacher", ["overview", "courses", "library", "questionBank", "exams"], true],
    ["sales", ["orders", "students"], true],
    ["no area", [], true],
  ];
  it.each(cases)("%s", (_name, areas, behaviour) => {
    h.areas = areas;
    h.flags = { behavior_tracking: behaviour };
    const old = render(<Provider store={store()}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
    const expected = hrefs(old.container.querySelector("nav") as Element);
    cleanup();
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    expect(hrefs(screen.getByRole("navigation"))).toEqual(expected);
  });
});

describe("module keys", () => {
  it("exams off: no exams item; the question bank stays (core), in both navs", () => {
    h.areas = ALL_AREAS;
    h.flags = { behavior_tracking: true };
    h.features = [];
    const old = render(<Provider store={store()}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
    const oldHrefs = hrefs(old.container.querySelector("nav") as Element);
    cleanup();
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    const newHrefs = hrefs(screen.getByRole("navigation"));
    for (const list of [oldHrefs, newHrefs]) {
      expect(list).not.toContain("/exams");
      expect(list).toContain("/question-bank");
      expect(list).toContain("/courses");
    }
  });

  it("online_sales off: no Orders item, in both navs; on: the item is there", () => {
    const navs = () => {
      const old = render(<Provider store={store()}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
      const oldHrefs = hrefs(old.container.querySelector("nav") as Element);
      cleanup();
      render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
      const newHrefs = hrefs(screen.getByRole("navigation"));
      cleanup();
      return [oldHrefs, newHrefs];
    };
    h.features = ["exams"];
    for (const list of navs()) {
      expect(list).not.toContain("/orders");
      expect(list).toContain("/students");
    }
    h.features = ["exams", "online_sales"];
    for (const list of navs()) expect(list).toContain("/orders");
  });

  it("student_tracking off: no Behaviour item even with behavior_tracking on, in both navs; both on: the item is there", () => {
    const navs = () => {
      const old = render(<Provider store={store()}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
      const oldHrefs = hrefs(old.container.querySelector("nav") as Element);
      cleanup();
      render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
      const newHrefs = hrefs(screen.getByRole("navigation"));
      cleanup();
      return [oldHrefs, newHrefs];
    };
    h.flags = { behavior_tracking: true };
    h.features = ["exams", "online_sales"];
    for (const list of navs()) {
      expect(list).not.toContain("/behavior");
      expect(list).toContain("/reports");
    }
    h.features = ["exams", "online_sales", "student_tracking"];
    for (const list of navs()) expect(list).toContain("/behavior");
    h.flags = { behavior_tracking: false };   // the server flag stays a sub-switch
    for (const list of navs()) expect(list).not.toContain("/behavior");
  });
});

describe("badges come only from the overview's counts", () => {
  it("maps the waiting counts to their items; missing or zero counts show nothing", () => {
    expect(navBadges(undefined)).toEqual({});
    expect(navBadges({ pending_students: { count: 3, items: [] }, pending_orders: { count: 4, amount: 0, oldest: null, with_proof: 0 },
      pending_grading: { count: 7, oldest_days: 1, items: [] } })).toEqual({ "/students": 3, "/exams": 7 });
    // orders: what staff must act on (proofs to review), not every unpaid order
    expect(navBadges({ pending_orders: { count: 4, amount: 0, oldest: null, with_proof: 2 } })).toEqual({ "/orders": 2 });
  });

  it("draws them on the nav, with the same polling as the staff home", () => {
    h.overview = { attention: { pending_students: { count: 3, items: [] }, pending_orders: { count: 130, amount: 9, oldest: null, with_proof: 120 } }, today: {}, feed: [] };
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByRole("link", { name: /Students/ }).querySelector('[data-badge="/students"]')).toHaveTextContent("3");
    expect(within(nav).getByRole("link", { name: /Orders/ }).querySelector('[data-badge="/orders"]')).toHaveTextContent("99+");
    expect(nav.querySelector('[data-badge="/exams"]')).toBeNull();
    expect(h.overviewArgs.at(-1)).toEqual([undefined, { skip: false, pollingInterval: 120_000 }]);
  });

  it("no overview area: no call and no badges", () => {
    h.areas = ["students", "orders"];
    h.overview = { attention: { pending_students: { count: 3, items: [] } }, today: {}, feed: [] };
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    expect(screen.getByRole("navigation").querySelector("[data-badge]")).toBeNull();
    expect(h.overviewArgs.at(-1)).toEqual([undefined, { skip: true, pollingInterval: 120_000 }]);
  });
});

describe("the nav's own controls", () => {
  it("collapses to icons and remembers it; links keep their names", () => {
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Collapse the menu" }));
    expect(screen.getByTestId("staff-side-nav")).toHaveAttribute("data-collapsed", "true");
    expect(localStorage.getItem(NAV_COLLAPSED_KEY)).toBe("1");
    expect(screen.getByRole("link", { name: "Courses" })).toBeInTheDocument();
    expect(screen.queryByText("Navigation")).toBeNull();
    cleanup();

    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    expect(screen.getByTestId("staff-side-nav")).toHaveAttribute("data-collapsed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Expand the menu" }));
    expect(localStorage.getItem(NAV_COLLAPSED_KEY)).toBe("0");
  });

  it("theme toggle and sign out (the current sign-out: the session ends)", () => {
    const toggleTheme = vi.fn();
    shell("v2", "light", toggleTheme);
    fireEvent.click(screen.getByRole("button", { name: "Dark mode" }));
    expect(toggleTheme).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(h.endSession).toHaveBeenCalledWith("r");
  });
});

describe("the lecture studio is full screen in the redesign (design fix plan PR 15)", () => {
  function at(version: UiVersion, path: string) {
    return render(
      <Provider store={store()}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter initialEntries={[path]}>
            <Routes><Route element={<AppLayout />}>
              <Route path="studio/lectures/:lectureId" element={<p>studio body</p>} />
              <Route path="library" element={<p>library body</p>} />
            </Route></Routes>
          </MemoryRouter>
        </StaffUiContext.Provider>
      </Provider>,
    );
  }
  it("v2: no side nav on the studio; other pages keep it", () => {
    at("v2", "/studio/lectures/4?course=3");
    expect(screen.getByText("studio body")).toBeInTheDocument();
    expect(screen.queryByTestId("staff-side-nav")).toBeNull();
    cleanup();
    at("v2", "/library");
    expect(screen.getByTestId("staff-side-nav")).toBeInTheDocument();
  });
  it("v1: the current Sidebar stays on the studio, as today", () => {
    const { container } = at("v1", "/studio/lectures/4");
    expect(container.querySelector(".nav-item")).not.toBeNull();
  });
});

describe("service paused: the banner in both shells (P2-4)", () => {
  it.each(["v1", "v2"] as const)("%s: at the top of the page area, above the page; none when not paused", (version) => {
    const view = shell(version);
    expect(view.container.querySelector("[data-suspended-banner]")).toBeNull();
    cleanup();
    h.featuresState = { state: "valid", days_left: 20, suspended: true, support_whatsapp_url: null };
    const paused = shell(version);
    const main = paused.container.querySelector("main")!;
    const banner = main.querySelector("[data-suspended-banner]");
    expect(banner).not.toBeNull();
    expect(main.firstElementChild).toBe(banner);
    expect(within(main).getByText("page body")).toBeInTheDocument();
  });
});

describe("the \"Powered by khatwa\" signature (board: the bottom of the staff sidebar)", () => {
  const signature = (root: ParentNode) => root.querySelector("[data-khatwa-supported]");

  it("v2: shown by default as the last line of the side nav, after the collapse button, with the wordmark", () => {
    shell("v2");
    const nav = screen.getByTestId("staff-side-nav");
    const sig = signature(nav);
    expect(sig).not.toBeNull();
    expect(sig?.textContent).toBe("Powered by");
    expect(within(nav).getByRole("img", { name: "khatwa" })).toBeInTheDocument();
    const foot = nav.lastElementChild as HTMLElement;
    expect(foot.lastElementChild).toBe(sig);
    expect(sig?.previousElementSibling?.tagName).toBe("BUTTON");
  });

  it("shown when the server says nothing about it (an older server)", () => {
    h.poweredBy = undefined;
    shell("v2");
    expect(signature(screen.getByTestId("staff-side-nav"))).not.toBeNull();
  });

  it("hidden when the server says powered_by_khatwa is false", () => {
    h.poweredBy = false;
    shell("v2");
    expect(signature(screen.getByTestId("staff-side-nav"))).toBeNull();
  });

  it("no flash: nothing until the config answered; a failed request shows it", () => {
    h.answered = false;
    const first = shell("v2");
    expect(signature(first.container)).toBeNull();
    cleanup();
    h.failed = true;
    shell("v2");
    expect(signature(screen.getByTestId("staff-side-nav"))).not.toBeNull();
  });

  it("collapsed to icons the nav has no room for it", () => {
    localStorage.setItem(NAV_COLLAPSED_KEY, "1");
    shell("v2");
    expect(signature(screen.getByTestId("staff-side-nav"))).toBeNull();
  });

  it("v1 (the current Sidebar) ends with it too, and hides with the same switch", () => {
    const { container } = shell("v1");
    expect(signature(container)).not.toBeNull();
    cleanup();
    h.poweredBy = false;
    expect(signature(shell("v1").container)).toBeNull();
  });
});
