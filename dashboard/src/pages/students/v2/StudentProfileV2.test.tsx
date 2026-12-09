/* The redesigned student profile (staff_ui_v2): the same request, the same tabs under the same feature and permission,
   the same actions from the server's `actions`, notes only with `permissions.notes`, and the parent accounts in their
   own section. Made-up fixture data only. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentSearch, LocationProbe, nextPage } from "@/test/pager";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext } from "@/lib/confirm";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { StudentProfile } from "@/services/academicApi";
import { StudentProfilePage } from "../StudentProfilePage";

vi.setConfig({ testTimeout: 30_000 });

const NONE = { approve: false, reject: false, suspend: false, unsuspend: false, reset_password: false, logout_all: false, grant_course: false, revoke_course: false };
const profile = (over: Partial<StudentProfile> = {}): StudentProfile => ({
  user_id: 42, status: "approved", suspension_reason: "", actions: { ...NONE } as StudentProfile["actions"], profile_id: 5, track: "SCHOOL",
  name: "Fixture Learner", account: { phone_number: "01000000042", is_active: true, is_suspended: false, date_joined: "2026-01-01T00:00:00Z", last_login: null },
  personal: { full_name: "Fixture Learner", age: 16, academic_grade: "2", is_approved: true, approved_at: "2026-01-02T00:00:00Z", registered_at: "2026-01-01T00:00:00Z" },
  contact: { personal_phone: "01000000042", father_phone: "01000000043", mother_phone: null, email: null },
  parents: [{ relation: "Father", phone: "01000000043", last_login: null }],
  enrollments: [{ course_id: 3, title: "Fixture course", source: "ADMIN", since: "2026-01-03T00:00:00Z" }],
  permissions: { contact: true, exams: false, activity: false, notes: true, add_note: true, grade: false, manage_all_notes: false },
  notes_count: 1,
  note_categories: [{ id: 1, name_ar: "عام", name_en: "General" }],
  overview: { courses: 1, completion_pct: 40, avg_exam_pct: null, exams_taken: null, pending_reviews: 2, active_days_30: null, last_login: null },
  ...over,
});

const h = vi.hoisted(() => {
  const done = (value: unknown = {}) => vi.fn(() => ({ unwrap: async () => value }));
  return {
    me: undefined as unknown,
    features: [] as string[],
    flags: {} as Record<string, boolean>,
    profile: undefined as unknown,
    profileArgs: [] as unknown[][],
    notesArgs: [] as unknown[][],
    notesTotal: 1,
    m: {} as Record<string, ReturnType<typeof vi.fn>>,
    forget: vi.fn(),
    done,
  };
});
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: h.flags } }) }));
vi.mock("@/services/studioApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {
  useGetStudentInteractiveResultsQuery: { summary: { checkpoints: 1, completed: 1, first_try_correct: 1, attempts: 1, pending_review: 0 }, lectures: [] },
}));
vi.mock("@/services/academicApi", async (orig) => {
  const stubbed = (await import("@/test/apiStubs")).stubHooks(await orig(), {}, h.m);
  return {
    ...stubbed,
    useResetStudentPasswordMutation: () => [h.m.useResetStudentPasswordMutation, { isLoading: false, reset: h.forget }],
    useGetStudentProfileQuery: (...args: unknown[]) => { h.profileArgs.push(args); return { data: h.profile, isLoading: false, isError: false }; },
    useGetStudentNotesQuery: (...args: unknown[]) => {
      h.notesArgs.push(args);
      return { data: { count: h.notesTotal, page: (args[0] as { page: number }).page, results: [{ id: 9, student: 42, category: 1, category_name_ar: "عام", category_name_en: "General", body: "Fixture note", visible_to_family: false, author: 1, author_name: "Fixture Teacher", created_at: "2026-02-01T00:00:00Z", updated_at: "2026-02-01T00:00:00Z", can_edit: true }] }, isLoading: false };
    },
  };
});
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));

const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Fixture"], permissions });
const VIEW = ["students.view_generalsecondarystudent"];

beforeEach(() => {
  for (const n of ["useStudentActionMutation", "useCreateStudentNoteMutation", "useUpdateStudentNoteMutation", "useDeleteStudentNoteMutation"]) h.m[n] = h.done();
  h.m.useResetStudentPasswordMutation = h.done({ temporary_password: "fixture-pass-1" });
  h.forget.mockClear();
  h.profile = profile();
  h.profileArgs = [];
  h.notesArgs = [];
  h.features = ["exams"];
  h.flags = {};
});
afterEach(() => { cleanup(); h.me = undefined; h.notesTotal = 1; });

function open({ version = "v2", perms = VIEW }: { version?: UiVersion; perms?: string[] } = {}) {
  h.me = staff(perms);
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(
    <Provider store={store}>
      <ConfirmContext.Provider value={() => Promise.resolve(true)}>
        <StaffUiContext.Provider value={{ version, theme: "dark", toggleTheme: () => {} }}>
          <MemoryRouter initialEntries={["/students/42/profile"]}>
            <Routes><Route path="/students/:userId/profile" element={<StudentProfilePage />} /></Routes>
            <LocationProbe />
          </MemoryRouter>
        </StaffUiContext.Provider>
      </ConfirmContext.Provider>
    </Provider>,
  );
}
const tabNames = () => screen.getAllByRole("tab").map((x) => x.textContent?.replace(/\d+$/, ""));

describe("profile: the staff_ui_v2 switch", () => {
  it("v1 draws the current profile, v2 the redesigned one (same request)", () => {
    const v1 = open({ version: "v1" });
    expect(v1.container.querySelector('[data-screen="student-profile-v2"]')).toBeNull();
    cleanup();
    const v2 = open();
    expect(v2.container.querySelector('[data-screen="student-profile-v2"]')?.closest(".staff-v2")).toHaveAttribute("data-staff-theme", "dark");
    expect(h.profileArgs.at(-1)).toEqual([42]);
  });
});

describe("tabs and links keep their checks", () => {
  it("the interactive tab needs the feature and courses.view_assessmentattempt", () => {
    h.features = ["exams", "student_tracking"];
    open();
    expect(tabNames()).toEqual(["Overview", "Exams & mistakes", "Attendance & activity", "Notes"]);
    cleanup();
    h.features = ["exams", "interactive_questions", "student_tracking"];
    open();
    expect(tabNames()).not.toContain("Interactive questions");
    cleanup();
    open({ perms: [...VIEW, "courses.view_assessmentattempt"] });
    expect(screen.getAllByRole("tab")).toHaveLength(5);
  });

  it("the activity tab follows the student_tracking module, in v1 and v2", () => {
    for (const version of ["v1", "v2"] as const) {
      h.features = ["exams"];
      open({ version });
      const names = () => tabNames().map((n) => n?.trim());
      expect(names()).not.toContain("Attendance & activity");
      expect(names()).toHaveLength(3);   // overview, exams, notes
      cleanup();
      h.features = ["exams", "student_tracking"];
      open({ version });
      expect(names()).toContain("Attendance & activity");
      expect(names()).toHaveLength(4);
      cleanup();
      // §2.3: the key ON with its behavior_tracking sub-switch flag OFF counts as OFF
      h.flags = { behavior_tracking: false };
      open({ version });
      expect(names()).not.toContain("Attendance & activity");
      expect(names()).toHaveLength(3);
      cleanup();
      h.flags = { behavior_tracking: true };
      open({ version });
      expect(names()).toContain("Attendance & activity");
      cleanup();
      h.flags = {};
    }
  });

  it("back to students needs the students area; exam review links need the examReview area", () => {
    open({ perms: ["students.view_studentnote"] });
    expect(screen.queryByRole("link", { name: "Students" })).toBeNull();
    expect(screen.queryByRole("link", { name: /review exams/i })).toBeNull();
    cleanup();
    open();
    expect(screen.getByRole("link", { name: "Students" })).toHaveAttribute("href", "/students");
  });

  it("sections the server leaves out say so, as today", () => {
    open();
    fireEvent.click(screen.getByRole("tab", { name: /Exams/ }));
    expect(screen.getByText(/can.t view/i)).toBeInTheDocument();
  });

  it("exams OFF: no exams tab, exam tiles, performance card or review link (no 'locked' trace), in v1 and v2", () => {
    const perms = [...VIEW, "courses.view_assessmentattempt"];
    for (const version of ["v1", "v2"] as const) {
      h.features = [];
      h.me = undefined;
      open({ version, perms });
      const names = () => tabNames().map((n) => n?.trim());
      expect(names()).not.toContain("Exams & mistakes");
      expect(screen.queryByText(/can.t view/i)).toBeNull();          // the overview's performance card is gone too
      expect(screen.queryByText("Average exam grade")).toBeNull();
      expect(screen.queryByText("Exams taken")).toBeNull();
      expect(screen.queryByText("Waiting for grading")).toBeNull();
      expect(screen.queryByRole("link", { name: /review exams/i })).toBeNull();
      cleanup();
      h.features = ["exams"];
      open({ version, perms });
      expect(names()).toContain("Exams & mistakes");
      expect(screen.getByText("Exams taken")).toBeInTheDocument();
      cleanup();
    }
  });
});

describe("parent accounts: their own section", () => {
  it("shown with contact and a parent; hidden without contact permission", () => {
    const { container } = open();
    expect(container.querySelector('[data-section="parents"]')).toHaveTextContent("01000000043");
    cleanup();
    h.profile = profile({ permissions: { ...profile().permissions, contact: false } });
    const again = open();
    expect(again.container.querySelector('[data-section="parents"]')).toBeNull();
  });
});

describe("actions come from the server's `actions`", () => {
  it("none allowed: only add note", () => {
    open();
    const panel = screen.getByRole("region", { name: /actions/i });
    expect(within(panel).getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Add note"]);
  });

  it("approve and suspend send the same action requests", async () => {
    h.profile = profile({ status: "pending", actions: { ...NONE, approve: true, suspend: true } as StudentProfile["actions"] });
    open();
    expect(screen.getByRole("status")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Approve/ }));
    await waitFor(() => expect(h.m.useStudentActionMutation).toHaveBeenCalledWith({ userId: 42, action: "approve" }));
    fireEvent.click(screen.getByRole("button", { name: /^Suspend/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Fixture reason" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Suspend/ }));
    await waitFor(() => expect(h.m.useStudentActionMutation).toHaveBeenCalledWith({ userId: 42, action: "suspend", reason: "Fixture reason" }));
  });
});

describe("notes", () => {
  it("lists and adds notes with the same requests; locked without the permission", async () => {
    open();
    fireEvent.click(screen.getByRole("tab", { name: /Notes/ }));
    expect(h.notesArgs.at(-1)).toEqual([{ student: 42, page: 1 }, { skip: false }]);
    expect(screen.getByText("Fixture note")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Add note" }), { target: { value: "Fixture new note" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add note" }).at(-1) as HTMLElement);
    await waitFor(() => expect(h.m.useCreateStudentNoteMutation).toHaveBeenCalledWith({ student: 42, category: 1, body: "Fixture new note", visible_to_family: true }));
    cleanup();

    h.profile = profile({ permissions: { ...profile().permissions, notes: false, add_note: false } });
    open();
    fireEvent.click(screen.getByRole("tab", { name: /Notes/ }));
    expect(h.notesArgs.at(-1)?.[1]).toEqual({ skip: true });
    expect(screen.queryByText("Fixture note")).toBeNull();
  });
});

describe("profile v2 notes: server pagination (demo feedback G)", () => {
  it("the notes list asks for page 2, kept in the URL", () => {
    h.notesTotal = 45;
    open();
    fireEvent.click(screen.getByRole("tab", { name: /Notes/ }));
    nextPage();
    expect(h.notesArgs.at(-1)?.[0]).toEqual({ student: 42, page: 2 });
    expect(currentSearch().get("page")).toBe("2");
  });
});

describe("reset password (students.reset_password, per track: the server's actions.reset_password)", () => {
  const allowed = () => profile({ actions: { ...NONE, reset_password: true } as StudentProfile["actions"] });
  const button = () => screen.queryByRole("button", { name: /Reset password/ });

  it("hidden without the permission, shown with it", () => {
    open();
    expect(button()).toBeNull();
    cleanup();
    h.profile = allowed();
    open();
    expect(button()).toBeInTheDocument();
  });

  it("generate: choose, confirm, then the password shown once with a copy button; closing forgets it", async () => {
    h.profile = allowed();
    open();
    fireEvent.click(button() as HTMLElement);
    let dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("[data-step]")).toHaveAttribute("data-step", "choose");
    expect(within(dialog).getByRole("radio", { name: /Generate a password/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    expect(dialog.querySelector("[data-step]")).toHaveAttribute("data-step", "confirm");
    expect(h.m.useResetStudentPasswordMutation).not.toHaveBeenCalled();     // nothing sent before the confirm
    expect(dialog).toHaveTextContent(/signed out on every device/);
    expect(dialog).toHaveTextContent(/new password at their next sign-in/);
    fireEvent.click(within(dialog).getByRole("button", { name: /Reset password/ }));
    await waitFor(() => expect(h.m.useResetStudentPasswordMutation).toHaveBeenCalledWith({ userId: 42, generate: true }));
    dialog = await screen.findByRole("dialog", { name: "Temporary password" });
    expect(dialog.querySelector("[data-temporary-password]")).toHaveTextContent("fixture-pass-1");
    expect(within(dialog).getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/won.t be shown again/);
    expect(h.forget).toHaveBeenCalled();   // the mutation's answer is dropped from the store right away

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("fixture-pass-1")).toBeNull();
    fireEvent.click(button() as HTMLElement);                                 // opening again starts from scratch
    expect(screen.getByRole("dialog").querySelector("[data-step]")).toHaveAttribute("data-step", "choose");
    expect(screen.queryByText("fixture-pass-1")).toBeNull();
  });

  it("type: sends the typed password, shows the answer once; an error goes back to the choice", async () => {
    h.profile = allowed();
    h.m.useResetStudentPasswordMutation = vi.fn(() => ({ unwrap: async () => { throw { status: 400, data: { password: ["Fixture validator message."] } }; } }));
    open();
    fireEvent.click(button() as HTMLElement);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Type a password/ }));
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
    fireEvent.change(dialog.querySelector('input[type="password"]') as HTMLElement, { target: { value: "Fixture-Typed-9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Reset password/ }));
    await waitFor(() => expect(h.m.useResetStudentPasswordMutation).toHaveBeenCalledWith({ userId: 42, password: "Fixture-Typed-9" }));
    expect(await within(dialog).findByText("Fixture validator message.")).toBeInTheDocument();
    expect(dialog.querySelector("[data-step]")).toHaveAttribute("data-step", "choose");
    expect((dialog.querySelector('input[type="password"]') as HTMLInputElement).value).toBe("");  // not kept

    h.m.useResetStudentPasswordMutation = h.done({ temporary_password: "Fixture-Typed-9" });
    fireEvent.change(dialog.querySelector('input[type="password"]') as HTMLElement, { target: { value: "Fixture-Typed-9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Reset password/ }));
    const shown = await screen.findByRole("dialog", { name: "Temporary password" });
    expect(shown.querySelector("[data-temporary-password]")).toHaveTextContent("Fixture-Typed-9");
    fireEvent.click(within(shown).getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Fixture-Typed-9")).toBeNull();
  });

  it("rate limited: says so", async () => {
    h.profile = allowed();
    h.m.useResetStudentPasswordMutation = vi.fn(() => ({ unwrap: async () => { throw { status: 429, data: { detail: "x" } }; } }));
    open();
    fireEvent.click(button() as HTMLElement);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Reset password/ }));
    expect(await within(dialog).findByText(/Too many password resets/)).toBeInTheDocument();
  });
});
