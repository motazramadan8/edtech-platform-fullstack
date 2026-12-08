/* Staff & permissions (staff_ui_v2): the current screen (v1) and the redesigned one (v2) run the same cases. The same
   requests with the same arguments and bodies, the same guards (who may edit whom, superuser-only boxes and role
   editing, grantable roles only), the same confirms, and the password field only where the current screen has it,
   never logged or stored. Made-up fixture data only. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";
import { ConfirmContext } from "@/lib/confirm";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { CatalogApp, Role, StaffMe, StaffMember } from "@/services/staffApi";
import { StaffPage } from "../StaffPage";

vi.setConfig({ testTimeout: 30_000 });

const member = (id: number, over: Partial<StaffMember> = {}): StaffMember => ({
  id, full_name: `Fixture Staff ${id}`, phone_number: `0100000001${id}`, is_staff: true, is_superuser: false, is_active: true,
  date_joined: "2026-01-01T10:00:00Z", last_login: null, roles: ["Fixture Role A"], direct_permissions: [], effective_permission_count: null, ...over,
});
const role = (id: number, name: string, permissions: string[], over: Partial<Role> = {}): Role => ({
  id, name, permissions, is_builtin: false, user_count: 0, users: [], ...over,
});
const CATALOG: CatalogApp[] = [{ app: "courses", label: "Fixture courses", models: [{ model: "course", label: "Fixture course", label_en: "Course", permissions: [
  { code: "courses.view_course", action: "view", name: "Can view course" },
  { code: "courses.change_course", action: "change", name: "Can change course" },
] }] }];

const h = vi.hoisted(() => {
  const done = (value: unknown = {}) => vi.fn<(arg?: unknown) => { unwrap: () => Promise<unknown> }>(() => ({ unwrap: async () => value }));
  return {
    me: undefined as unknown,
    rows: [] as unknown[],
    roles: [] as unknown[],
    total: undefined as number | undefined,
    rolesTotal: undefined as number | undefined,
    staffArgs: [] as unknown[][],
    rolesPageArgs: [] as unknown[][],
    m: {} as Record<string, ReturnType<typeof vi.fn>>,
    done,
  };
});
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/staffApi", async (orig) => {
  const stubbed = (await import("@/test/apiStubs")).stubHooks(await orig(), {}, h.m);
  return {
    ...stubbed,
    useStaffMeQuery: () => ({ data: h.me, isLoading: false }),
    useListStaffQuery: (...args: unknown[]) => {
      h.staffArgs.push(args);
      return { data: { count: h.total ?? h.rows.length, page: (args[0] as { page: number }).page, superusers: 1, results: h.rows }, isLoading: false };
    },
    useListRolesQuery: () => ({ data: h.roles, isLoading: false }),
    useListRolesPageQuery: (...args: unknown[]) => {
      h.rolesPageArgs.push(args);
      return { data: { count: h.rolesTotal ?? h.roles.length, page: (args[0] as { page: number }).page, results: h.roles }, isLoading: false };
    },
    usePermissionCatalogQuery: () => ({ data: CATALOG, isLoading: false }),
  };
});
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const ME = 1;
const OWNER: StaffMe = { id: ME, full_name: "Fixture Owner", is_superuser: true, can_manage_staff: true, roles: [], permissions: [] };
const MANAGER: StaffMe = { id: ME, full_name: "Fixture Manager", is_superuser: false, can_manage_staff: true, roles: ["Fixture Role A"], permissions: ["courses.view_course"] };
const VIEWER: StaffMe = { id: ME, full_name: "Fixture Viewer", is_superuser: false, can_manage_staff: false, roles: [], permissions: [] };

beforeEach(() => {
  for (const n of ["useCreateStaffMutation", "useUpdateStaffMutation", "useDeleteStaffMutation", "useLogoutStaffMutation",
    "useCreateRoleMutation", "useUpdateRoleMutation", "useDeleteRoleMutation"]) h.m[n] = h.done({ id: 90 });
  h.m.useDuplicateRoleMutation = h.done({ id: 91 });
  h.rows = [member(ME, { full_name: "Fixture Me", is_superuser: true }), member(2), member(3, { full_name: "Fixture Super", is_superuser: true, roles: [] })];
  h.roles = [
    role(10, "Fixture Role A", ["courses.view_course"], { user_count: 1, users: [{ id: 2, phone_number: "01000000012", full_name: "Fixture Staff 2" }] }),
    role(11, "Fixture Role B", ["courses.change_course"]),
    role(12, "Fixture Built-in", ["courses.view_course"], { is_builtin: true }),
  ];
  h.staffArgs = [];
  h.rolesPageArgs = [];
});
afterEach(() => { cleanup(); h.me = undefined; h.total = undefined; h.rolesTotal = undefined; vi.restoreAllMocks(); });

function open(version: UiVersion, me: StaffMe, confirm = true) {
  h.me = me;
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={() => Promise.resolve(confirm)}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter><StaffPage /><LocationProbe /></MemoryRouter>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}
/** a staff row: the v2 table row, or the current page's row */
const row = (name: string) => screen.getByText(name).closest("tr, .ce-row") as HTMLElement;
const calls = (hook: string) => h.m[hook].mock.calls.map((c) => c[0]);

describe("staff: the staff_ui_v2 switch", () => {
  it("v1 draws the current page; v2 the redesigned one", () => {
    const v1 = open("v1", OWNER);
    expect(v1.container.querySelector('[data-screen="staff-v2"]')).toBeNull();
    cleanup();
    const v2 = open("v2", OWNER);
    expect(v2.container.querySelector('[data-screen="staff-v2"]')).not.toBeNull();
  });
});

describe.each(["v1", "v2"] as const)("staff users (%s)", (version) => {
  it("lists with the same arguments; search sends the trimmed text from page 1", () => {
    open(version, OWNER);
    expect(h.staffArgs.at(-1)).toEqual([{ page: 1, search: undefined }]);
    fireEvent.change(screen.getByPlaceholderText("Search name, phone or role…"), { target: { value: "  Fixture  " } });
    expect(h.staffArgs.at(-1)).toEqual([{ page: 1, search: "Fixture" }]);
  });

  it("a superuser manages every other row and edits only their own name and phone", () => {
    open(version, OWNER);
    const self = row("Fixture Me");
    expect(within(self).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(self).getByRole("button", { name: /Edit me/ })).toBeInTheDocument();
    for (const name of ["Fixture Staff 2", "Fixture Super"]) {
      for (const b of ["Edit", "Reset password", "Sign out everywhere", "Disable", "Delete"]) {
        expect(within(row(name)).getByRole("button", { name: b })).toBeInTheDocument();
      }
    }
    expect(screen.getByRole("button", { name: /Add staff user/ })).toBeInTheDocument();
  });

  it("a manager who is not a superuser can't act on a superuser or on themselves", () => {
    open(version, MANAGER);
    expect(within(row("Fixture Super")).queryAllByRole("button")).toHaveLength(0);
    expect(within(row("Fixture Me")).queryAllByRole("button")).toHaveLength(0);
    expect(within(row("Fixture Staff 2")).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("without can_manage_staff: the notice, no add and no row actions", () => {
    open(version, VIEWER);
    expect(screen.getByText(/You can view staff and roles/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add staff user/ })).toBeNull();
    for (const name of ["Fixture Me", "Fixture Staff 2", "Fixture Super"]) expect(within(row(name)).queryAllByRole("button")).toHaveLength(0);
  });

  it("disable, sign out everywhere and delete: the same calls after a confirm, none when it is declined", async () => {
    open(version, OWNER);
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Disable" }));
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Sign out everywhere" }));
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("useDeleteStaffMutation")).toEqual([2]));
    expect(calls("useUpdateStaffMutation")).toEqual([{ id: 2, is_active: false }]);
    expect(calls("useLogoutStaffMutation")).toEqual([2]);
    cleanup();
    for (const n of ["useUpdateStaffMutation", "useDeleteStaffMutation", "useLogoutStaffMutation"]) h.m[n].mockClear();
    open(version, OWNER, false);
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Disable" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls("useDeleteStaffMutation")).toEqual([]);
    expect(calls("useUpdateStaffMutation")).toEqual([]);
  });

  it("creating staff (superuser): the same body, the initial password once, nothing logged or stored", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
    open(version, OWNER);
    fireEvent.click(screen.getByRole("button", { name: /Add staff user/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Mona Ali"), { target: { value: " Fixture New " } });
    fireEvent.change(within(dialog).getByPlaceholderText("01XXXXXXXXX"), { target: { value: "+20 100 000 0055" } });
    const pw = within(dialog).getByPlaceholderText("Min 8 chars, not only digits");
    expect(pw).toHaveAttribute("type", "password");
    expect(pw).toHaveAttribute("autocomplete", "new-password");
    fireEvent.change(pw, { target: { value: "fixture-Pass-77" } });
    expect(within(dialog).getByRole("checkbox", { name: /Superuser/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Fixture Role B/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Create staff user/ }));
    await waitFor(() => expect(calls("useCreateStaffMutation")).toHaveLength(1));
    expect(calls("useCreateStaffMutation")[0]).toEqual({
      full_name: "Fixture New", phone_number: "01000000055", roles: ["Fixture Role B"], permissions: [], is_active: true,
      is_superuser: false, password: "fixture-Pass-77",
    });
    const logged = logs.flatMap((s) => s.mock.calls).map((c) => c.map(String).join(" "));
    expect(logged.filter((l) => l.includes("fixture-Pass-77"))).toEqual([]);
    expect(JSON.stringify({ ...localStorage })).not.toContain("fixture-Pass-77");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("fixture-Pass-77");
  });

  it("a manager who is not a superuser: no superuser box, only grantable roles, no is_superuser in the body", async () => {
    open(version, MANAGER);
    fireEvent.click(screen.getByRole("button", { name: /Add staff user/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("checkbox", { name: /Superuser/ })).toBeNull();
    expect(within(dialog).getByRole("checkbox", { name: /Fixture Role A/ })).toBeEnabled();
    expect(within(dialog).getByRole("checkbox", { name: /Fixture Role B/ })).toBeDisabled();
    fireEvent.change(within(dialog).getByPlaceholderText("01XXXXXXXXX"), { target: { value: "01000000066" } });
    fireEvent.change(within(dialog).getByPlaceholderText("Min 8 chars, not only digits"), { target: { value: "fixture-Pass-88" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Fixture Role A/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Create staff user/ }));
    await waitFor(() => expect(calls("useCreateStaffMutation")).toHaveLength(1));
    expect(calls("useCreateStaffMutation")[0]).toEqual({
      full_name: "", phone_number: "01000000066", roles: ["Fixture Role A"], permissions: [], is_active: true, password: "fixture-Pass-88",
    });
  });

  it("a manager can't tick an extra permission they don't hold; one they hold is sent", async () => {
    open(version, MANAGER);
    fireEvent.click(screen.getByRole("button", { name: /Add staff user/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Customize permissions" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fixture course: Can change course" }));
    expect(await within(dialog).findByText("You can't grant permissions you don't have yourself.")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "Fixture course: Can change course" })).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fixture course: Can view course" }));
    fireEvent.change(within(dialog).getByPlaceholderText("01XXXXXXXXX"), { target: { value: "01000000067" } });
    fireEvent.change(within(dialog).getByPlaceholderText("Min 8 chars, not only digits"), { target: { value: "fixture-Pass-89" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Create staff user/ }));
    await waitFor(() => expect(calls("useCreateStaffMutation")).toHaveLength(1));
    expect(calls("useCreateStaffMutation")[0]).toMatchObject({ roles: [], permissions: ["courses.view_course"] });
  });

  it("the local checks stop a bad save; editing has no password field", async () => {
    open(version, OWNER);
    fireEvent.click(screen.getByRole("button", { name: /Add staff user/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Create staff user/ }));
    expect(await screen.findByText("Phone number is required.")).toBeInTheDocument();
    expect(calls("useCreateStaffMutation")).toEqual([]);
    cleanup();
    open(version, OWNER);
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByPlaceholderText("Min 8 chars, not only digits")).toBeNull();
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls("useUpdateStaffMutation")).toHaveLength(1));
    expect(calls("useUpdateStaffMutation")[0]).toEqual({
      id: 2, full_name: "Fixture Staff 2", phone_number: "01000000012", roles: ["Fixture Role A"], permissions: [], is_active: true, is_superuser: false,
    });
  });

  it("editing yourself sends only your name and phone", async () => {
    open(version, OWNER);
    fireEvent.click(within(row("Fixture Me")).getByRole("button", { name: /Edit me/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls("useUpdateStaffMutation")).toHaveLength(1));
    expect(calls("useUpdateStaffMutation")[0]).toEqual({ id: ME, full_name: "Fixture Me", phone_number: "01000000011" });
  });

  it("a new password: at least 8 characters, then only { id, password }", async () => {
    open(version, OWNER);
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Reset password" }));
    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByPlaceholderText("New password");
    fireEvent.change(input, { target: { value: "short" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Set password/ }));
    expect(await within(dialog).findByText("At least 8 characters.")).toBeInTheDocument();
    expect(calls("useUpdateStaffMutation")).toEqual([]);
    fireEvent.change(input, { target: { value: "fixture-Pass-99" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Set password/ }));
    await waitFor(() => expect(calls("useUpdateStaffMutation")).toEqual([{ id: 2, password: "fixture-Pass-99" }]));
  });
});

describe.each(["v1", "v2"] as const)("roles (%s)", (version) => {
  const openRoles = (me: StaffMe) => {
    open(version, me);
    fireEvent.click(screen.getByRole("tab", { name: /Roles & permissions/ }));
  };

  it("not a superuser: read only (no new, duplicate, delete or save)", () => {
    openRoles(MANAGER);
    expect(h.rolesPageArgs.at(-1)).toEqual([{ page: 1 }]);
    expect(screen.queryByRole("button", { name: /New role/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Fixture Role B/ }));
    for (const b of [/Duplicate/, /Delete/, /Save role/]) expect(screen.queryByRole("button", { name: b })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Fixture course: Can change course" })).toBeDisabled();
  });

  it("a superuser: save, duplicate and delete (after the confirm) send the same calls", async () => {
    openRoles(OWNER);
    fireEvent.click(screen.getByRole("button", { name: /Fixture Role B/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Fixture course: Can view course" }));
    fireEvent.click(screen.getByRole("button", { name: /Save role/ }));
    await waitFor(() => expect(calls("useUpdateRoleMutation")).toEqual([
      { id: 11, name: "Fixture Role B", permissions: ["courses.change_course", "courses.view_course"] },
    ]));
    fireEvent.click(screen.getByRole("button", { name: /Duplicate/ }));
    await waitFor(() => expect(calls("useDuplicateRoleMutation")).toEqual([11]));
    fireEvent.click(screen.getByRole("button", { name: /Fixture Role A/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    await waitFor(() => expect(calls("useDeleteRoleMutation")).toEqual([10]));
  });

  it("a built-in role can only be duplicated; a new role needs a name", async () => {
    openRoles(OWNER);
    fireEvent.click(screen.getByRole("button", { name: /Fixture Built-in/ }));
    expect(screen.getByRole("button", { name: /Duplicate/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save role/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete$/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /New role/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create role/ }));
    expect(await screen.findByText("Give the role a name.")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("e.g. Moderator"), { target: { value: " Fixture Role C " } });
    fireEvent.click(screen.getByRole("button", { name: /Create role/ }));
    await waitFor(() => expect(calls("useCreateRoleMutation")).toEqual([{ name: "Fixture Role C", permissions: [] }]));
  });
});

describe("staff v2 only", () => {
  it("counts read in the singular for one; Escape in the permission filter clears it and keeps the editor open", () => {
    h.rows = [member(2)];
    h.roles = [role(10, "Fixture Role A", ["courses.view_course"], { user_count: 1 })];
    open("v2", OWNER);
    expect(screen.getByText(/1 staff · 1 superuser$/)).toBeInTheDocument();
    fireEvent.click(within(row("Fixture Staff 2")).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Customize permissions" }));
    const filter = within(dialog).getByRole("searchbox", { name: "Filter permissions" });
    fireEvent.change(filter, { target: { value: "fixture" } });
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(filter).toHaveValue("");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    open("v2", OWNER);
    fireEvent.click(screen.getByRole("tab", { name: /Roles & permissions/ }));
    expect(screen.getByText("1 permissions · 1 user")).toBeInTheDocument();
  });
});

describe("staff v2: server pagination (demo feedback G)", () => {
  it("staff users: the pager asks for page 2 (kept in the URL); a search goes back to page 1", () => {
    h.total = 45;
    open("v2", OWNER);
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(pageOf(h.staffArgs.at(-1))).toBe(2);
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "0100" } });
    expect(pageOf(h.staffArgs.at(-1))).toBe(1);
    expect(currentSearch().get("page")).toBeNull();
  });

  it("roles: their own page in the URL (?roles_page=), apart from the staff list's", () => {
    h.rolesTotal = 45;
    open("v2", OWNER);
    fireEvent.click(screen.getByRole("tab", { name: /Roles & permissions/ }));
    nextPage();
    expect(pageOf(h.rolesPageArgs.at(-1))).toBe(2);
    expect(currentSearch().get("roles_page")).toBe("2");
    expect(currentSearch().get("page")).toBeNull();
  });
});
