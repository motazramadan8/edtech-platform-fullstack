/* Settings lookup tables (staff_ui_v2): the current screen (v1) and the redesigned one (v2) run the same cases. Each
   tab only with its view permission, add / change / delete only with theirs, and the same requests, bodies and
   confirms. Made-up fixture data only. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext } from "@/lib/confirm";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { SettingItem } from "@/services/settingsApi";
import { SettingsPage } from "../SettingsPage";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";

vi.setConfig({ testTimeout: 30_000 });

const item = (id: number, over: Partial<SettingItem> = {}): SettingItem => ({
  id, name_ar: `Fixture AR ${id}`, name_en: `Fixture EN ${id}`, is_active: true, order: id, ...over,
});

const h = vi.hoisted(() => {
  const done = () => vi.fn<(arg?: unknown) => { unwrap: () => Promise<unknown> }>(() => ({ unwrap: async () => ({}) }));
  return {
    me: undefined as unknown,
    rows: [] as unknown[],
    total: undefined as number | undefined,
    pageArgs: [] as unknown[][],
    confirms: [] as { title: string }[],
    m: {} as Record<string, ReturnType<typeof vi.fn>>,
    done,
  };
});
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/settingsApi", async (orig) => {
  const stubbed = (await import("@/test/apiStubs")).stubHooks(await orig(), {}, h.m);
  return {
    ...stubbed,
    useGetLookupPageQuery: (...args: unknown[]) => {
      h.pageArgs.push(args);
      return { data: { count: h.total ?? h.rows.length, page: (args[0] as { page: number }).page, results: h.rows }, isLoading: false, isFetching: false };
    },
  };
});
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: [], isLoading: false }) }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const ALL_TABS = ["Question topics", "Note categories", "Nationalities", "Governorates", "Education Systems", "Contact Slots", "English Levels"];
const OWNER: StaffMe = { id: 1, is_superuser: true, can_manage_staff: true, roles: [], permissions: [] };
const staff = (permissions: string[]): StaffMe => ({ id: 2, is_superuser: false, can_manage_staff: false, roles: ["Fixture"], permissions });

beforeEach(() => {
  for (const n of ["useCreateLookupMutation", "useUpdateLookupMutation", "useDeleteLookupMutation"]) h.m[n] = h.done();
  h.rows = [item(1), item(2, { usage_count: 3 }), item(3, { is_active: false })];
  h.pageArgs = [];
  h.confirms = [];
});
afterEach(() => { cleanup(); h.me = undefined; h.total = undefined; });

function open(version: UiVersion, me: StaffMe, confirm = true) {
  h.me = me;
  const store = configureStore({ reducer: { none: () => 0 } });
  const ask = (o: { title: string }) => { h.confirms.push(o); return Promise.resolve(confirm); };
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={ask as never}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter><SettingsPage /><LocationProbe /></MemoryRouter>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}
const row = (text: string) => screen.getByText(text).closest("tr, .ce-row") as HTMLElement;
const calls = (hook: string) => h.m[hook].mock.calls.map((c) => c[0]);
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(name) }));

describe("settings: the staff_ui_v2 switch", () => {
  it("v1 draws the current page; v2 the redesigned one", () => {
    const v1 = open("v1", OWNER);
    expect(v1.container.querySelector('[data-screen="settings-v2"]')).toBeNull();
    cleanup();
    const v2 = open("v2", OWNER);
    expect(v2.container.querySelector('[data-screen="settings-v2"]')).not.toBeNull();
  });
});

describe.each(["v1", "v2"] as const)("settings lookups (%s)", (version) => {
  it("a superuser sees every table; the first one loads with the same arguments", () => {
    open(version, OWNER);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent?.trim())).toEqual(ALL_TABS);
    expect(h.pageArgs.at(-1)).toEqual([{ resource: "question-topics", page: 1, search: undefined }]);
    openTab("Governorates");
    expect(h.pageArgs.at(-1)).toEqual([{ resource: "governorates", page: 1, search: undefined }]);
    fireEvent.change(screen.getByPlaceholderText("Search…"), { target: { value: " cairo " } });
    expect(h.pageArgs.at(-1)).toEqual([{ resource: "governorates", page: 1, search: "cairo" }]);
  });

  it("view only: just the permitted tab, no add, edit or delete, and the switch is disabled", () => {
    open(version, staff(["settings_app.view_nationality"]));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent?.trim())).toEqual(["Nationalities"]);
    expect(screen.queryByRole("button", { name: /Add Item/ })).toBeNull();
    const r = row("Fixture AR 1");
    expect(within(r).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(r).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(r).getByRole("button", { pressed: true })).toBeDisabled();
  });

  it("each action follows its own permission", () => {
    open(version, staff(["settings_app.view_nationality", "settings_app.change_nationality"]));
    expect(screen.queryByRole("button", { name: /Add Item/ })).toBeNull();
    expect(within(row("Fixture AR 1")).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(row("Fixture AR 1")).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(row("Fixture AR 1")).getByRole("button", { pressed: true })).toBeEnabled();
  });

  it("add, edit and switch off: the same bodies", async () => {
    open(version, OWNER);
    openTab("Nationalities");
    fireEvent.click(screen.getByRole("button", { name: /Add Item/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Arabic" }), { target: { value: " Fixture new AR " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Fill in the required fields (*).")).toBeInTheDocument();
    expect(calls("useCreateLookupMutation")).toEqual([]);
    fireEvent.change(screen.getByRole("textbox", { name: "English" }), { target: { value: "Fixture new EN" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("useCreateLookupMutation")).toEqual([
      { resource: "nationalities", body: { name_ar: "Fixture new AR", name_en: "Fixture new EN", is_active: true, order: 3 } },
    ]));

    fireEvent.click(within(row("Fixture AR 1")).getByRole("button", { name: "Edit" }));
    const ar = screen.getByDisplayValue("Fixture AR 1");
    fireEvent.change(ar, { target: { value: "Fixture AR 1b" } });
    fireEvent.keyDown(ar, { key: "Enter" });
    await waitFor(() => expect(calls("useUpdateLookupMutation")).toEqual([
      { resource: "nationalities", id: 1, body: { name_ar: "Fixture AR 1b", name_en: "Fixture EN 1" } },
    ]));

    fireEvent.click(within(row("Fixture AR 3")).getByRole("button", { pressed: false }));
    await waitFor(() => expect(calls("useUpdateLookupMutation")).toHaveLength(2));
    expect(calls("useUpdateLookupMutation")[1]).toEqual({ resource: "nationalities", id: 3, body: { is_active: true } });
  });

  it("delete: unused after the confirm; in use offers deactivate instead and never deletes", async () => {
    open(version, OWNER);
    openTab("Nationalities");
    fireEvent.click(within(row("Fixture AR 2")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("useUpdateLookupMutation")).toEqual([{ resource: "nationalities", id: 2, body: { is_active: false } }]));
    expect(h.confirms.map((c) => c.title)).toEqual(["“Fixture AR 2” is in use"]);
    fireEvent.click(within(row("Fixture AR 1")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("useDeleteLookupMutation")).toEqual([{ resource: "nationalities", id: 1 }]));
    cleanup();
    h.m.useDeleteLookupMutation.mockClear();
    open(version, OWNER, false);
    openTab("Nationalities");
    fireEvent.click(within(row("Fixture AR 1")).getByRole("button", { name: "Delete" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls("useDeleteLookupMutation")).toEqual([]);
  });
});

describe("settings v2: server pagination (demo feedback G)", () => {
  it("page 2 in the URL; a search goes back to page 1; another table opens on its first page", () => {
    h.total = 45;
    open("v2", OWNER);
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(pageOf(h.pageArgs.at(-1))).toBe(2);
    expect(currentSearch().get("question-topics_page")).toBe("2");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fix" } });
    expect(pageOf(h.pageArgs.at(-1))).toBe(1);
    nextPage();
    h.pageArgs = [];
    openTab("Nationalities");
    // the new table's requests: page 1 only, never the other table's page 2
    expect(h.pageArgs.map((a) => a[0])).toEqual(h.pageArgs.map(() => expect.objectContaining({ resource: "nationalities", page: 1 })));
    expect(h.pageArgs.length).toBeGreaterThan(0);
  });
});
