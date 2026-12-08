/* The redesigned Students list and approval queue (staff_ui_v2): the same requests with the same arguments, the same
   actions with the same mutations, each behind the same permission as the current page. Made-up fixture data only. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext } from "@/lib/confirm";
import { ConfirmProvider } from "@/components/lib/ConfirmDialog";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { Student } from "@/types";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";
import { StudentsPage } from "../StudentsPage";

vi.setConfig({ testTimeout: 30_000 });

const student = (id: number, over: Partial<Student> = {}): Student => ({
  id, user: 100 + id, full_name: `Fixture Student ${id}`, first_name: "Fixture", second_name: "Second", third_name: "Third", last_name: `S${id}`, age: 16, gender: "M",
  phone_number: `0100000000${id}`, personal_phone: `0100000000${id}`, father_phone: "01000000091", mother_phone: "01000000092",
  email: null, guardian_occupation: "Fixture job", academic_grade: "2", school_name: "Fixture school", education_system: 1,
  nationality: 1, governorate: 1, preferred_contact_time: null, birth_certificate: "/media/fixture/birth.png", national_id_card: null,
  residence_permit: null, original_nationality_doc: null, passport_copy: null, is_approved: false, approved_at: null,
  created_at: "2026-11-01T10:00:00Z", is_active: true, is_suspended: false, suspended_at: null, suspension_reason: "", status: "pending", ...over,
});

const h = vi.hoisted(() => {
  const done = (value: unknown = {}) => vi.fn(() => ({ unwrap: async () => value }));
  return {
    me: undefined as unknown,
    rows: [] as unknown[],
    total: undefined as number | undefined,
    studentArgs: [] as unknown[][],
    pendingArgs: [] as unknown[][],
    other: { count: 2, page: 1, results: [
      { track: "IG", id: 7, name: "Fixture IG One", phone: "01000000071", created_at: "2026-11-02T10:00:00Z" },
      { track: "ADULT", id: 8, name: "Fixture Adult One", phone: "01000000081", created_at: "2026-11-03T10:00:00Z" },
    ] },
    m: {} as Record<string, ReturnType<typeof vi.fn>>,
    done,
  };
});
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/settingsApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));
vi.mock("@/services/studentsApi", async (orig) => {
  const stubbed = (await import("@/test/apiStubs")).stubHooks(await orig(), {}, h.m);
  return {
    ...stubbed,
    useGetStudentsQuery: (...args: unknown[]) => {
      h.studentArgs.push(args);
      const page = (args[0] as { page?: number }).page ?? 1;
      return { data: { count: h.total ?? h.rows.length, page, results: h.rows }, isLoading: false, isFetching: false };
    },
    useGetPendingTracksPageQuery: (...args: unknown[]) => { h.pendingArgs.push(args); return { data: h.other, isLoading: false }; },
  };
});
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const CHANGE = ["students.view_generalsecondarystudent", "students.change_generalsecondarystudent", "students.change_igstudent", "students.change_adultlearner"];
const VIEW = ["students.view_generalsecondarystudent"];
const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Fixture"], permissions });

beforeEach(() => {
  for (const n of ["useApproveStudentMutation", "useRejectStudentMutation", "useUnsuspendStudentMutation", "useDecidePendingMutation", "useUpdateStudentMutation"]) h.m[n] = h.done();
  h.m.useSuspendStudentMutation = h.done(student(2, { status: "suspended", is_suspended: true, suspension_reason: "Fixture reason" }));
  h.rows = [student(1), student(2, { status: "approved", is_approved: true }), student(3, { status: "suspended", is_suspended: true })];
  h.studentArgs = [];
  h.pendingArgs = [];
});
afterEach(() => { cleanup(); h.me = undefined; h.total = undefined; });

function open({ version = "v2", perms = CHANGE, confirm = true }: { version?: UiVersion; perms?: string[]; confirm?: boolean } = {}) {
  h.me = staff(perms);
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={() => Promise.resolve(confirm)}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter><StudentsPage /><LocationProbe /></MemoryRouter>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}
const table = () => screen.getByRole("table", { name: "Students" });
const row = (name: string) => within(table()).getByText(name).closest("tr") as HTMLElement;

describe("students: the staff_ui_v2 switch", () => {
  it("v1 draws the current page; v2 the redesigned one", () => {
    const v1 = open({ version: "v1" });
    expect(v1.container.querySelector('[data-screen="students-v2"]')).toBeNull();
    cleanup();
    const v2 = open();
    expect(v2.container.querySelector('[data-screen="students-v2"]')?.closest(".staff-v2")).not.toBeNull();
  });
});

describe("the same requests as the current page", () => {
  it("status tabs and search send the same arguments; the IG / adult count is page 1 of its queue", () => {
    open();
    expect(h.studentArgs.at(-1)).toEqual([{ page: 1, search: undefined, status: undefined }, { skip: false }]);
    expect(h.pendingArgs[0]).toEqual([{ page: 1, tracks: "IG,ADULT" }]);
    fireEvent.click(screen.getByRole("tab", { name: "Waiting for approval" }));
    expect(h.studentArgs.at(-1)).toEqual([{ page: 1, search: undefined, status: "pending" }, { skip: false }]);
    fireEvent.change(screen.getByRole("searchbox", { name: /search/i }), { target: { value: "0100" } });
    expect(h.studentArgs.at(-1)).toEqual([{ page: 1, search: "0100", status: "pending" }, { skip: false }]);
    fireEvent.click(screen.getByRole("tab", { name: /IG & adult waiting/ }));
    expect(h.studentArgs.at(-1)?.[1]).toEqual({ skip: true });
    expect(screen.getByRole("tab", { name: /IG & adult waiting/ })).toHaveTextContent("2");
  });

  it("a sticky header and an empty state with a way back when the search finds nothing", () => {
    h.rows = [];
    open();
    expect(table().querySelector("th")?.className).toMatch(/sticky/);
    expect(screen.getByText("No students found")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });
});

describe("actions: same mutations, same permission", () => {
  it("approve, reject (after a confirm), suspend with a reason, reactivate", async () => {
    open();
    fireEvent.click(within(row("Fixture Student 1")).getByRole("button", { name: /Approve/ }));
    expect(h.m.useApproveStudentMutation).toHaveBeenCalledWith(1);
    fireEvent.click(within(row("Fixture Student 1")).getByRole("button", { name: /Reject/ }));
    await waitFor(() => expect(h.m.useRejectStudentMutation).toHaveBeenCalledWith(1));

    fireEvent.click(within(row("Fixture Student 2")).getByRole("button", { name: /Suspend/ }));
    const dialog = screen.getByRole("dialog", { name: /Fixture Student 2/ });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Fixture reason" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend student" }));
    await waitFor(() => expect(h.m.useSuspendStudentMutation).toHaveBeenCalledWith({ id: 2, reason: "Fixture reason" }));

    fireEvent.click(within(row("Fixture Student 3")).getByRole("button", { name: /Reactivate/ }));
    await waitFor(() => expect(h.m.useUnsuspendStudentMutation).toHaveBeenCalledWith(3));
  });

  it("a declined confirm sends nothing", async () => {
    open({ confirm: false });
    fireEvent.click(within(row("Fixture Student 1")).getByRole("button", { name: /Reject/ }));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.m.useRejectStudentMutation).not.toHaveBeenCalled();
  });

  it("view-only staff see the list and the panel but no action or edit", () => {
    open({ perms: VIEW });
    expect(within(table()).queryAllByRole("button")).toHaveLength(0);
    fireEvent.click(row("Fixture Student 1"));
    const panel = screen.getByTestId("students-v2-inspector");
    expect(within(panel).queryByRole("button", { name: /Approve|Reject|Edit/ })).toBeNull();
    expect(within(panel).getByRole("link", { name: /full profile/i })).toHaveAttribute("href", "/students/101/profile");
  });

  it("IG / adult queue: approve and reject call the same decision, per-track permission", async () => {
    open({ perms: [...VIEW, "students.change_igstudent"] });
    fireEvent.click(screen.getByRole("tab", { name: /IG & adult waiting/ }));
    const queue = screen.getByRole("table", { name: /IG and adult/i });
    const ig = within(queue).getByText("Fixture IG One").closest("tr") as HTMLElement;
    const adult = within(queue).getByText("Fixture Adult One").closest("tr") as HTMLElement;
    expect(within(adult).queryByRole("button")).toBeNull();
    fireEvent.click(within(ig).getByRole("button", { name: /Approve/ }));
    await waitFor(() => expect(h.m.useDecidePendingMutation).toHaveBeenCalledWith({ track: "IG", id: 7, decision: "approve" }));
  });
});

describe("the side panel", () => {
  it("opens from the keyboard (Enter on the row), shows the documents, closes on Escape", () => {
    open();
    const r = row("Fixture Student 1");
    expect(r).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(r, { key: "Enter" });
    const panel = screen.getByTestId("students-v2-inspector");
    expect(within(panel).getByRole("img", { name: "Birth Certificate" })).toHaveAttribute("src", expect.stringContaining("/media/fixture/birth.png"));
    expect(within(panel).getAllByText("Not uploaded").length).toBe(4);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("students-v2-inspector")).toBeNull();
  });

  it("Escape on the real confirm prompt over the panel closes the prompt only; focus goes back to the row", async () => {
    h.me = staff(CHANGE);
    const store = configureStore({ reducer: { none: () => 0 } });
    render(
      <Provider store={store}>
        <ConfirmProvider>
          <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
            <MemoryRouter><StudentsPage /></MemoryRouter>
          </StaffUiContext.Provider>
        </ConfirmProvider>
      </Provider>,
    );
    const r = row("Fixture Student 1");
    r.focus();
    fireEvent.keyDown(r, { key: "Enter" });
    const panel = screen.getByTestId("students-v2-inspector");
    fireEvent.click(within(panel).getByRole("button", { name: /Reject/ }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByTestId("students-v2-inspector")).toBeInTheDocument();
    expect(h.m.useRejectStudentMutation).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("students-v2-inspector")).toBeNull();
    expect(row("Fixture Student 1")).toHaveFocus();
  });

  it("Enter on a row's own button acts on the button, not the row", () => {
    open();
    fireEvent.keyDown(within(row("Fixture Student 1")).getByRole("button", { name: /Approve/ }), { key: "Enter" });
    expect(screen.queryByTestId("students-v2-inspector")).toBeNull();
  });

  it("edit sends only the changed fields, with the same mutation", async () => {
    open();
    fireEvent.click(row("Fixture Student 2"));
    fireEvent.click(screen.getByRole("button", { name: /Edit details/ }));
    const dialog = screen.getByRole("dialog", { name: /Edit Fixture Student 2/ });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /School Name/ }), { target: { value: "Fixture school two" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(h.m.useUpdateStudentMutation).toHaveBeenCalledWith({ id: 2, school_name: "Fixture school two" }));
  });
});

describe("server pagination (demo feedback G)", () => {
  it("the pager asks for page 2 (kept in the URL); a status tab or a search goes back to page 1", () => {
    h.total = 45;
    open();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(pageOf(h.studentArgs.at(-1))).toBe(2);
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.click(screen.getByRole("tab", { name: "Waiting for approval" }));
    expect(pageOf(h.studentArgs.at(-1))).toBe(1);
    nextPage();
    expect(pageOf(h.studentArgs.at(-1))).toBe(2);
    fireEvent.change(screen.getByRole("searchbox", { name: /search/i }), { target: { value: "0100" } });
    expect(pageOf(h.studentArgs.at(-1))).toBe(1);
    expect(currentSearch().get("page")).toBeNull();
  });

  it("the IG / adult queue: its own pages through the same pager", () => {
    const before = h.other;
    h.other = { ...before, count: 45 };
    try {
      open();
      fireEvent.click(screen.getByRole("tab", { name: /IG & adult waiting/ }));
      nextPage();
      expect(h.pendingArgs.at(-1)).toEqual([{ page: 2, tracks: "IG,ADULT" }]);
      expect(currentSearch().get("page")).toBe("2");
    } finally { h.other = before; }
  });

  it("rows per page: 50 is sent as page_size and starts again at page 1", () => {
    h.total = 120;
    open();
    nextPage();
    fireEvent.change(within(pager()).getByRole("combobox", { name: "Rows per page" }), { target: { value: "50" } });
    expect(h.studentArgs.at(-1)?.[0]).toMatchObject({ page: 1, page_size: 50 });
    expect(currentSearch().get("page_size")).toBe("50");
  });
});
