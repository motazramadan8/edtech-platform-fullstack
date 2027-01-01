import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";

/* The redesigned student follow-up (staff_ui_v2): the same calls with the same filters, only the open view's call,
   the same fields, and profile links only with the student-profile area. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  sessions: [] as [unknown, unknown][],
  events: [] as [unknown, unknown][],
  total: undefined as number | undefined,
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/reportsApi", async (orig) => ({
  ...(await orig()),
  useGetBehaviorSessionsQuery: (arg: unknown, opts: unknown) => {
    h.sessions.push([arg, opts]);
    return { data: { count: h.total ?? 1, next: null, previous: null, page: (arg as { page?: number }).page ?? 1, results: [
      { id: 5, user: 41, session_id: "s", started_at: "2026-01-15T09:00:00Z", ended_at: null, total_idle_seconds: 420, page_views: 12, user_name: "Fixture Student", user_phone: "01000000041" },
    ] } };
  },
  useGetBehaviorEventsQuery: (arg: unknown, opts: unknown) => {
    h.events.push([arg, opts]);
    return { data: { count: h.total ?? 2, next: null, previous: null, page: (arg as { page?: number }).page ?? 1, results: [
      { id: 7, user: 41, user_name: "Fixture Student", user_phone: "01000000041", session_key: "s", event_type: "video_seek", page: "/courses/3/lectures/1",
        metadata: { lecture_id: 1, position: 75, from: 60, to: 75, secret_field: "fixture-hidden-value" }, timestamp: "2026-01-15T09:05:00Z" },
      { id: 8, user: 42, user_name: null, user_phone: null, session_key: "t", event_type: "copy_text", page: "/courses/3", metadata: { selected: "fixture text" }, timestamp: "2026-01-15T09:06:00Z" },
    ] } };
  },
}));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

import { BehaviorPage } from "../BehaviorPage";
import { describe as summary } from "../useBehavior";
import { formatDurationV2 } from "@/lib/utils";
import i18n from "@/i18n";
import type { BehaviorEvent } from "@/types";
import { currentSearch, LocationProbe, nextPage, pageOf } from "@/test/pager";

const me = (permissions: string[]): StaffMe => ({ id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Support"], permissions });
const FULL = ["tracking.view_behaviorevent", "tracking.view_behaviorsession", "students.view_generalsecondarystudent"];

afterEach(() => { cleanup(); h.sessions = []; h.events = []; h.total = undefined; });

function renderBehavior({ version = "v2", permissions = FULL }: { version?: UiVersion; permissions?: string[] } = {}) {
  h.me = me(permissions);
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter><BehaviorPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

describe("behaviour: the staff_ui_v2 switch", () => {
  it("v1 draws the current page, v2 the redesigned one, with the same calls", () => {
    const v1 = renderBehavior({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    const first = { s: h.sessions[0], e: h.events[0] };
    cleanup(); h.sessions = []; h.events = [];
    const v2 = renderBehavior();
    expect(v2.container.querySelector(".staff-v2 [data-screen='behavior-v2']")).not.toBeNull();
    expect(h.sessions[0]).toEqual(first.s);
    expect(h.events[0]).toEqual(first.e);
    expect(h.events[0]).toEqual([{ page: 1, event_type: undefined, group: undefined, search: undefined, hide_noise: 1 }, { skip: false }]);
    expect(h.sessions[0]).toEqual([{ page: 1, search: undefined }, { skip: true }]);
  });

  it("loading: neither screen and no call", () => {
    const { container } = renderBehavior({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(h.events).toHaveLength(0);
  });
});

describe("behaviour v2", () => {
  it("a duration in the activity list has its unit in the page's language; the current screen's text stays as it was", async () => {
    const idle = { event_type: "idle_end", metadata: { idle_duration: 245 } } as unknown as BehaviorEvent;
    const watched = { event_type: "video_pause", metadata: { duration: 5 } } as unknown as BehaviorEvent;
    await i18n.changeLanguage("ar");
    try {
      expect(summary(idle, formatDurationV2)).toBe("4د 5ث");
      expect(summary(watched, formatDurationV2)).toBe("شاهد 5ث");
      expect(summary(idle)).toBe("4m 5s");
    } finally { await i18n.changeLanguage("en"); }
    expect(summary(idle, formatDurationV2)).toBe("4m 5s");
  });

  it("filters drive the same events call", () => {
    renderBehavior();
    fireEvent.click(screen.getByRole("button", { name: "Violations" }));
    expect(h.events.at(-1)).toEqual([{ page: 1, event_type: undefined, group: "violations", search: undefined, hide_noise: 1 }, { skip: false }]);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(h.events.at(-1)?.[0]).toMatchObject({ hide_noise: undefined });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "copy_text" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " fix " } });
    expect(h.events.at(-1)).toEqual([{ page: 1, event_type: "copy_text", group: "violations", search: "fix", hide_noise: undefined }, { skip: false }]);
  });

  it("events show the same summary and no other metadata", () => {
    renderBehavior();
    expect(screen.getByText(/Lecture #1/)).toBeInTheDocument();
    expect(screen.getByText(/“fixture text”/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("fixture-hidden-value");
    expect(screen.getByText("#42")).toBeInTheDocument();
  });

  it("sessions: only that call is made; idle time and status as today", () => {
    renderBehavior();
    fireEvent.click(screen.getByRole("tab", { name: "sessions" }));
    expect(h.sessions.at(-1)).toEqual([{ page: 1, search: undefined }, { skip: false }]);
    expect(h.events.at(-1)?.[1]).toEqual({ skip: true });
    expect(screen.getByText("12 views")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("profile links only with the student-profile area", () => {
    renderBehavior();
    expect(screen.getAllByRole("link", { name: "Fixture Student" })[0]).toHaveAttribute("href", "/students/41/profile");
    cleanup();
    renderBehavior({ permissions: ["tracking.view_behaviorevent"] });
    expect(screen.queryByRole("link", { name: "Fixture Student" })).toBeNull();
    expect(screen.getByText("Fixture Student")).toBeInTheDocument();
  });
});

describe("behaviour v2: server pagination (demo feedback G)", () => {
  it("events: page 2 in the URL; a filter or a search goes back to page 1", () => {
    h.total = 45;
    renderBehavior();
    nextPage();
    expect(pageOf(h.events.at(-1))).toBe(2);
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("combobox", { name: "Event type" }), { target: { value: "copy_text" } });
    expect(pageOf(h.events.at(-1))).toBe(1);
    nextPage();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fix" } });
    expect(pageOf(h.events.at(-1))).toBe(1);
    expect(currentSearch().get("page")).toBeNull();
  });

  it("sessions: their own page in the URL (?sessions_page=)", () => {
    h.total = 45;
    renderBehavior();
    fireEvent.click(screen.getByRole("tab", { name: /sessions/i }));
    nextPage();
    expect(pageOf(h.sessions.at(-1))).toBe(2);
    expect(currentSearch().get("sessions_page")).toBe("2");
  });
});
