import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import { currentSearch, LocationProbe, nextPage, pager } from "@/test/pager";
import { ExamsPage } from "../ExamsPage";

/* The redesigned exam management (staff_ui_v2): the same queries and mutations with the same arguments as the
   current ExamsPage, and the same per-action permissions. Made-up fixture data only. */
const h = vi.hoisted(() => {
  const calls: [string, unknown][] = [];
  return {
    calls,
    me: undefined as unknown,
    listArgs: [] as unknown[],
    assessments: [] as unknown[],
    total: undefined as number | undefined,
    questions: [] as unknown[],
    fail: null as unknown,
    mutation: (name: string) => () => [(arg: unknown) => {
      calls.push([name, arg]);
      const failure = h.fail;
      return Object.assign(Promise.resolve({ data: {} }), {
        unwrap: () => (failure ? Promise.reject(failure) : Promise.resolve({})),
      });
    }],
  };
});
vi.mock("@/services/coursesApi", async (orig) => ({
  ...(await orig()),
  useGetCoursesQuery: () => ({ data: [{ id: 3, title: "Fixture Course A" }] }),
  useGetCourseModulesQuery: (id: number, opts: { skip?: boolean }) => ({ data: opts?.skip ? [] : [{ id: 11, title: `Fixture unit of ${id}`, parent: null }], isFetching: false }),
  useGetAllAssessmentsQuery: (args: unknown) => {
    h.listArgs.push(args);
    return { data: { count: h.total ?? h.assessments.length, next: null, previous: null, page: (args as { page: number }).page, results: h.assessments }, isLoading: false, isFetching: false };
  },
  useGetAssessmentQuestionsQuery: () => ({ data: h.questions, isLoading: false }),
  useCreateAssessmentMutation: h.mutation("createAssessment"),
  useUpdateAssessmentMutation: h.mutation("updateAssessment"),
  useDeleteAssessmentMutation: h.mutation("deleteAssessment"),
  useCreateQuestionMutation: h.mutation("createQuestion"),
  useUpdateQuestionMutation: h.mutation("updateQuestion"),
  useDeleteQuestionMutation: h.mutation("deleteQuestion"),
  useCreateChoiceMutation: h.mutation("createChoice"),
  useUpdateChoiceMutation: h.mutation("updateChoice"),
  useDeleteChoiceMutation: h.mutation("deleteChoice"),
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => async () => true }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="v1-topbar">{title}</h1> }));

const ME = (permissions: string[]): StaffMe => ({ id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });
const ALL = ME(["courses.view_assessment", "courses.add_assessment", "courses.change_assessment", "courses.delete_assessment"]);
const VIEW = ME(["courses.view_assessment"]);

const assessment = (id: number, extra: Record<string, unknown> = {}) => ({
  id, module: 11, module_title: "Fixture unit 1", course_title: "Fixture Course A", title: `Fixture assessment ${id}`, description: "",
  assessment_type: "EXAM", time_limit: 30, order: 0, is_active: true, question_count: 2, ...extra,
});
const question = (id: number, type: string, choices: unknown[] = []) => ({ id, assessment: 9, question_type: type, text: `Fixture q ${id}`, image: null, order: id, max_selections: null, choices });

afterEach(() => { cleanup(); Object.assign(h, { me: undefined, listArgs: [], assessments: [], total: undefined, questions: [], fail: null }); h.calls.length = 0; });

function renderPage(version: UiVersion = "v2", me: StaffMe = ALL, path = "/exams/manage") {
  h.me = me;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={[path]}><ExamsPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}
const calls = () => h.calls.splice(0);

describe("ExamsPage switch", () => {
  it("draws the current page when staff_ui_v2 is off, the redesigned one for v2", () => {
    renderPage("v1");
    expect(screen.getByTestId("v1-topbar")).toBeInTheDocument();
    expect(document.querySelector('[data-screen="exams-manage-v2"]')).toBeNull();
    cleanup();
    renderPage("v2");
    expect(screen.queryByTestId("v1-topbar")).toBeNull();
    expect(document.querySelector('[data-screen="exams-manage-v2"]')).not.toBeNull();
  });
});

describe("the redesigned exam management", () => {
  it("filters with the same request arguments and shows the time limit as today", () => {
    h.assessments = [assessment(1), assessment(2, { assessment_type: "QUIZ", time_limit: null, is_active: false })];
    renderPage();
    expect(h.listArgs.at(-1)).toEqual({ course: undefined, type: undefined, page: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Quiz" }));
    expect(h.listArgs.at(-1)).toEqual({ course: undefined, type: "QUIZ", page: 1 });
    fireEvent.change(screen.getByRole("combobox", { name: "Course" }), { target: { value: "3" } });
    expect(h.listArgs.at(-1)).toEqual({ course: 3, type: "QUIZ", page: 1 });
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("30 min");
    expect(rows[1]).toHaveTextContent("Active");
    expect(rows[2]).toHaveTextContent("Hidden");
  });

  it("keeps every per-action permission: create, show / hide and delete", () => {
    h.assessments = [assessment(1)];
    renderPage("v2", VIEW);
    expect(screen.queryByRole("button", { name: /New Assessment/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide from students" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByRole("button", { name: /Questions/ })).toBeInTheDocument();
    cleanup();
    renderPage("v2", ALL);
    expect(screen.getByRole("button", { name: /New Assessment/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide from students" }));
    expect(calls()).toEqual([["updateAssessment", { id: 1, is_active: false }]]);
  });

  it("deletes after the confirmation", async () => {
    h.assessments = [assessment(1)];
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.calls).toEqual([["deleteAssessment", 1]]));
  });

  it("creates an assessment with the same body", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /New Assessment/ }));
    const form = document.querySelector("[data-create-assessment]") as HTMLElement;
    const [course, module, type] = within(form).getAllByRole("combobox");
    fireEvent.change(course, { target: { value: "3" } });
    fireEvent.change(module, { target: { value: "11" } });
    fireEvent.change(within(form).getByPlaceholderText("Assessment title..."), { target: { value: "Fixture new exam" } });
    fireEvent.change(type, { target: { value: "EXAM" } });
    fireEvent.change(within(form).getByRole("spinbutton"), { target: { value: "45" } });
    fireEvent.click(within(form).getByRole("button", { name: /Create Assessment/ }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toEqual(["createAssessment", {
      module: 11, title: "Fixture new exam", description: "", assessment_type: "EXAM", time_limit: 45, order: 0, is_active: true,
    }]);
  });

  it("?highlight= opens that assessment's questions", () => {
    h.assessments = [assessment(1), assessment(2)];
    renderPage("v2", ALL, "/exams/manage?highlight=2");
    expect(screen.getByRole("complementary", { name: "Fixture assessment 2" })).toBeInTheDocument();
  });

  it.each(["v1", "v2"] as const)("%s shows the server's message when a choice change is refused (answer-key lock)", async (version) => {
    h.assessments = [assessment(9)];
    h.questions = [question(1, "MCQ", [{ id: 5, question: 1, text: "Fixture A", is_correct: true, order: 0 }, { id: 6, question: 1, text: "Fixture B", is_correct: false, order: 1 }])];
    h.fail = { status: 400, data: { detail: "Fixture: the answer key is locked." } };
    renderPage(version);
    fireEvent.click(screen.getByRole("button", { name: /Questions/ }));
    fireEvent.click(await screen.findByText("Fixture q 1"));
    fireEvent.click(screen.getAllByRole("button", { name: "Mark as correct" })[0]);
    expect(await screen.findByText("Fixture: the answer key is locked.")).toBeInTheDocument();
    expect(calls()).toEqual([["updateChoice", { id: 6, is_correct: true }]]);
  });

  it("questions and choices: the same mutations and arguments as today", async () => {
    h.assessments = [assessment(9)];
    h.questions = [
      question(1, "MCQ", [{ id: 5, question: 1, text: "Fixture A", is_correct: true, order: 0 }, { id: 6, question: 1, text: "Fixture B", is_correct: false, order: 1 }]),
      question(2, "TRUE_FALSE"),
      question(3, "SHORT_ANSWER"),
    ];
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Questions/ }));
    const panel = screen.getByRole("complementary", { name: "Fixture assessment 9" });

    // add a question
    fireEvent.click(within(panel).getByRole("button", { name: /Add Question/ }));
    fireEvent.change(within(panel).getByPlaceholderText("Question text..."), { target: { value: "Fixture added" } });
    fireEvent.change(within(panel).getByRole("combobox", { name: "Type" }), { target: { value: "MULTI_SELECT" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls()).toEqual([["createQuestion", { assessment: 9, text: "Fixture added", question_type: "MULTI_SELECT", order: 3 }]]));

    const items = () => within(panel).getAllByRole("listitem").filter((li) => li.hasAttribute("data-question"));
    // edit a question's text
    fireEvent.click(within(items()[0]).getByRole("button", { name: "Edit question" }));
    const editBox = within(items()[0]).getByRole("textbox", { name: "Question text..." });
    fireEvent.change(editBox, { target: { value: "Fixture edited" } });
    fireEvent.keyDown(editBox, { key: "Enter" });
    await waitFor(() => expect(calls()).toEqual([["updateQuestion", { id: 1, text: "Fixture edited" }]]));

    // choices (the first question is expanded by its edit)
    fireEvent.click(within(items()[0]).getByRole("button", { name: "Mark as correct" }));
    expect(calls()).toEqual([["updateChoice", { id: 6, is_correct: true }]]);
    fireEvent.click(within(items()[0]).getAllByRole("button", { name: "Delete choice" })[0]);
    expect(calls()).toEqual([["deleteChoice", 5]]);
    fireEvent.change(within(items()[0]).getByPlaceholderText("New choice text..."), { target: { value: "Fixture C" } });
    fireEvent.click(within(items()[0]).getByRole("button", { name: /^Add$/ }));
    await waitFor(() => expect(calls()).toEqual([["createChoice", { question: 1, text: "Fixture C", is_correct: false, order: 2 }]]));

    // the true/false shortcut
    fireEvent.click(within(items()[1]).getByRole("button", { name: /Fixture q 2/ }));
    fireEvent.click(within(items()[1]).getByRole("button", { name: /Auto-add True\/False choices/ }));
    await waitFor(() => expect(h.calls).toHaveLength(2));
    expect(calls()).toEqual([
      ["createChoice", { question: 2, text: "True", is_correct: true, order: 0 }],
      ["createChoice", { question: 2, text: "False", is_correct: false, order: 1 }],
    ]);

    // delete a question after the confirmation
    fireEvent.click(within(items()[2]).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls()).toEqual([["deleteQuestion", 3]]));
  });
});

describe("exam management v2: server pagination (demo feedback G)", () => {
  it("the pager asks for page 2 (kept in the URL); a type or course filter goes back to page 1", () => {
    h.assessments = [assessment(1), assessment(2)];
    h.total = 45;
    renderPage();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(h.listArgs.at(-1)).toEqual({ course: undefined, type: undefined, page: 2 });
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Quiz" }));
    expect(h.listArgs.at(-1)).toEqual({ course: undefined, type: "QUIZ", page: 1 });
    nextPage();
    fireEvent.change(screen.getByRole("combobox", { name: "Course" }), { target: { value: "3" } });
    expect(h.listArgs.at(-1)).toEqual({ course: 3, type: "QUIZ", page: 1 });
    expect(currentSearch().get("page")).toBeNull();
  });
});
