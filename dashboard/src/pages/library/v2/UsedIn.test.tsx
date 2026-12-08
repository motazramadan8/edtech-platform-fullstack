import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext, type ConfirmOptions } from "@/lib/confirm";
import { StaffUiContext } from "@/lib/uiVersion";
import authReducer from "@/services/authSlice";
import { baseApi } from "@/services/baseApi";
import type { ItemUsage } from "@/types/library";

/* "Used in N" in the redesigned library: the count opens where the item is used, each place links to the course
   builder at that item, and "remove from here" goes through a confirmation and the builder's own placement removal,
   after which the library's count refreshes (RTK Query tags, real store; the network is a made-up fixture). */
const h = vi.hoisted(() => ({ me: undefined as unknown, features: [] as string[] }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig()), useFeature: (k: string) => h.features.includes(k) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

import { LibraryPage } from "../LibraryPage";

const course = (id: number, title: string, is_active = true) => ({ id, title, is_active });
const unit = (id: number, title: string, is_active = true) => ({ id, title, is_active });

let usages: ItemUsage[];
let calls: { method: string; path: string }[];

function fixtureUsages(): ItemUsage[] {
  return [
    { placement_id: 11, course: course(3, "Fixture course A"), unit: null, courses: [course(3, "Fixture course A")],
      path: ["Fixture course A"], hidden: false, hidden_by: null, can_remove: true },
    { placement_id: 12, course: null, unit: unit(5, "Fixture unit U", false), courses: [course(3, "Fixture course A"), course(4, "Fixture course B", false)],
      path: ["Fixture course A", "Fixture unit U"], hidden: true, hidden_by: "unit", can_remove: true },
    { placement_id: 13, course: null, unit: unit(6, "Fixture unit V"), courses: [],
      path: ["Fixture unit V"], hidden: false, hidden_by: null, can_remove: false },
  ];
}

const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const lecture = (id: number) => ({
  id, title: `Fixture lecture ${id}`, description: "", is_active: true, can_edit: true, created_by_phone: null,
  updated_at: "2026-01-15T09:00:00Z", video_source: "UPLOAD", video_provider: "", video_url: "", video_file_url: null,
  duration: 12, duration_seconds: 720, metadata_status: "DONE",
  usage_count: id === 1 ? usages.length : 0,
});

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(String(input), init);
  const { pathname } = new URL(req.url);
  const path = pathname.replace(/^\/api\//, "");
  calls.push({ method: req.method, path });
  if (req.method === "GET" && path === "dashboard/library/lectures/") {
    return json({ count: 2, next: null, previous: null, results: [lecture(1), lecture(2)] });
  }
  if (req.method === "GET" && path === "dashboard/library/lectures/1/usages/") {
    return json({ id: 1, kind: "lecture", title: "Fixture lecture 1", is_active: true, count: usages.length, results: usages });
  }
  const del = path.match(/^dashboard\/placements\/(\d+)\/$/);
  if (req.method === "DELETE" && del) {
    usages = usages.filter((u) => u.placement_id !== Number(del[1]));
    return new Response(null, { status: 204 });
  }
  return json({ detail: "not in the fixture" }, 404);
}

const ALL = ["coursemodule", "lecture", "document", "assessment"].flatMap((m) => ["view", "add", "change", "delete"].map((a) => `courses.${a}_${m}`));
const me: StaffMe = { id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Content Manager"], permissions: ALL };

let confirm: ReturnType<typeof vi.fn<(o: ConfirmOptions) => Promise<boolean>>>;

beforeEach(() => {
  usages = fixtureUsages();
  calls = [];
  h.me = me;
  confirm = vi.fn(async () => true);
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderLibrary() {
  const store = configureStore({
    reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer },
    middleware: (getDefault) => getDefault().concat(baseApi.middleware),
  });
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={confirm}>
        <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter initialEntries={["/library"]}><LibraryPage /></MemoryRouter>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}

const rowOf = (title: string) => screen.getByText(title).closest("tr") as HTMLElement;

async function openUsedIn() {
  renderLibrary();
  const button = await screen.findByRole("button", { name: "Used in 3 — show where" });
  expect(within(rowOf("Fixture lecture 1")).getByRole("button", { name: /^Used in/ })).toBe(button);
  fireEvent.click(button);
  const dialog = await screen.findByRole("dialog", { name: "Where “Fixture lecture 1” is used" });
  await within(dialog).findByText("Fixture unit U");
  return dialog;
}

const place = (dialog: HTMLElement, placementId: number) => dialog.querySelector(`[data-placement="${placementId}"]`) as HTMLElement;

describe("library v2: used in N", () => {
  it("the count is a button; it opens one row per place: course › unit, hidden places marked", async () => {
    const dialog = await openUsedIn();
    expect(dialog.querySelectorAll("[data-placement]")).toHaveLength(3);
    expect(place(dialog, 11)).toHaveTextContent("Fixture course A›Course root");
    expect(place(dialog, 12)).toHaveTextContent("Fixture course A");
    expect(place(dialog, 12)).toHaveTextContent("Fixture course B");
    expect(place(dialog, 12)).toHaveTextContent("Fixture unit U");
    expect(place(dialog, 12).querySelector("[data-also-in]")).toHaveTextContent("Also in:Fixture course Bnot published");
    expect(place(dialog, 12)).toHaveAttribute("data-hidden", "true");
    expect(within(place(dialog, 12)).getByText("Unit hidden from students")).toBeInTheDocument();
    expect(within(place(dialog, 13)).getByText("(not in any course yet)")).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "GET", path: "dashboard/library/lectures/1/usages/" });
  });

  it("each place links to the course builder at that item", async () => {
    const dialog = await openUsedIn();
    expect(within(place(dialog, 11)).getByRole("link", { name: "Open “Fixture course A” in the course builder" })).toHaveAttribute("href", "/courses/3?item=11");
    expect(within(place(dialog, 12)).getByRole("link", { name: "Fixture course B" })).toHaveAttribute("href", "/courses/4?item=12");
    expect(within(place(dialog, 12)).getByRole("link", { name: /Open/ })).toHaveAttribute("href", "/courses/3?item=12");
    expect(within(place(dialog, 13)).queryByRole("link")).toBeNull();   // a unit in no course: nothing to open
  });

  it("remove from here is not offered without the permission (can_remove)", async () => {
    const dialog = await openUsedIn();
    expect(within(place(dialog, 11)).getByRole("button", { name: /Remove/ })).toBeInTheDocument();
    expect(within(place(dialog, 13)).queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("asks first; cancelling sends nothing", async () => {
    confirm.mockResolvedValueOnce(false);
    const dialog = await openUsedIn();
    fireEvent.click(within(place(dialog, 12)).getByRole("button", { name: "Remove “Fixture lecture 1” from Fixture unit U" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: "Remove “Fixture lecture 1” from the unit “Fixture unit U”?", tone: "danger", confirmLabel: "Remove from here",
    });
    expect(String(confirm.mock.calls[0][0].message)).toContain("«Fixture course A», «Fixture course B»");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("removes through the placement endpoint, then the list and the library count refresh", async () => {
    const dialog = await openUsedIn();
    fireEvent.click(within(place(dialog, 11)).getByRole("button", { name: "Remove “Fixture lecture 1” from Fixture course A" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "dashboard/placements/11/" }));
    expect(confirm.mock.calls[0][0]).toMatchObject({ title: "Remove “Fixture lecture 1” from “Fixture course A”?" });
    await waitFor(() => expect(place(dialog, 11)).toBeNull());
    expect(within(dialog).getByRole("status")).toHaveTextContent("Removed from Fixture course A.");
    expect(await screen.findByRole("button", { name: "Used in 2 — show where" })).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "GET" && c.path === "dashboard/library/lectures/").length).toBeGreaterThan(1);
  });
});
