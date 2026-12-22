import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmContext } from "@/lib/confirm";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import { AssessmentEditorPage } from "../AssessmentEditorPage";

/* The redesigned assessment editor (staff_ui_v2): the same assessment query and the same link mutations with the
   same arguments as the current editor. Made-up fixture data only. */
const h = vi.hoisted(() => {
  const calls: [string, unknown][] = [];
  const link = (id: number, question: number, marks: string) => ({
    id, question, question_text: `Fixture linked question ${id}`, question_type: "MCQ", default_marks: "1.00", marks, order: id, issues: [],
  });
  return {
    calls,
    bankArgs: [] as unknown[],
    assessment: {
      id: 9, title: "Fixture unit exam", description: "", is_active: true, usage_count: 1, can_edit: true, created_by_phone: null,
      updated_at: "2026-01-01T00:00:00Z", assessment_type: "EXAM", time_limit: 30, reveal_answers: "AFTER_SUBMIT",
      question_count: 3, total_marks: "6.00", attempt_count: 2,
      questions: [link(1, 11, "2.00"), link(2, 12, "2.00"), link(3, 13, "2.00")],
    },
    mutation: (name: string) => () => [(arg: unknown) => {
      h.calls.push([name, arg]);
      return { unwrap: async () => ({ id: 55 }) };
    }, { isLoading: false }],
  };
});
vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig()),
  useGetAssessmentQuery: () => ({ data: h.assessment, isLoading: false, isError: false }),
  useListQuestionsQuery: (args: unknown) => {
    h.bankArgs.push(args);
    return {
      data: { count: 1, next: null, previous: null, results: [{ id: 21, text: "Fixture bank question", question_type: "MCQ", default_marks: "1.00", issues: [] }] },
      isFetching: false,
    };
  },
  useListTopicsQuery: () => ({ data: [] }),
  useUpdateAssessmentQuestionMutation: h.mutation("update"),
  useRemoveAssessmentQuestionMutation: h.mutation("remove"),
  useReorderAssessmentQuestionsMutation: h.mutation("reorder"),
  useAddAssessmentQuestionMutation: h.mutation("add"),
  useSaveQuestionMutation: h.mutation("save"),
  useCreateTopicMutation: h.mutation("topic"),
}));
// the AI Speaking Reviewer is a separate feature (its own tests): off here, as for a client without it
vi.mock("@/pages/speaking/useSpeakingEnabled", () => ({ useSpeakingEnabled: () => false }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="v1-topbar">{title}</h1> }));

afterEach(() => { cleanup(); h.calls = []; h.bankArgs = []; });

function renderEditor(version: UiVersion = "v2", confirm: () => Promise<boolean> = () => Promise.resolve(true)) {
  return render(
    <ConfirmContext.Provider value={confirm}>
      <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
        <MemoryRouter initialEntries={["/assessments/9"]}>
          <Routes><Route path="/assessments/:assessmentId" element={<AssessmentEditorPage />} /></Routes>
        </MemoryRouter>
      </StaffUiContext.Provider>
    </ConfirmContext.Provider>,
  );
}

describe("AssessmentEditorPage switch", () => {
  it("draws the current editor when staff_ui_v2 is off, the redesigned one for v2", () => {
    renderEditor("v1");
    expect(screen.getByTestId("v1-topbar")).toBeInTheDocument();
    expect(document.querySelector('[data-screen="assessment-editor-v2"]')).toBeNull();
    cleanup();
    renderEditor("v2");
    expect(screen.queryByTestId("v1-topbar")).toBeNull();
    expect(document.querySelector('[data-screen="assessment-editor-v2"]')).not.toBeNull();
  });
});

describe("the redesigned assessment editor", () => {
  it("shows the summary, the attempts warning and every linked question", () => {
    renderEditor();
    expect(screen.getByRole("heading", { level: 1, name: "Fixture unit exam" })).toBeInTheDocument();
    const summary = document.querySelector("[data-assessment-summary]") as HTMLElement;
    expect(summary).toHaveTextContent("3 questions");
    expect(summary).toHaveTextContent("Total 6.00 marks");
    expect(summary).toHaveTextContent("30 min");
    expect(screen.getByRole("note")).toHaveTextContent(/^2 attempts exist/);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("link", { name: "Back to the library" })).toHaveAttribute("href", "/library");
  });

  it("saves marks on blur only when changed, reorders by swapping, and removes the link after a confirm", async () => {
    renderEditor();
    const marks = screen.getByRole("spinbutton", { name: "Marks for question 2" });
    fireEvent.blur(marks);
    expect(h.calls).toEqual([]);
    fireEvent.change(marks, { target: { value: "3" } });
    fireEvent.blur(marks);
    expect(h.calls).toEqual([["update", { id: 2, marks: "3" }]]);
    h.calls = [];
    expect(screen.getAllByRole("button", { name: "Up" })[0]).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Down" })[2]).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Down" })[0]);
    expect(h.calls).toEqual([["reorder", { assessment: 9, ordered_ids: [2, 1, 3] }]]);
    h.calls = [];
    fireEvent.click(screen.getAllByRole("button", { name: "Remove from assessment" })[2]);
    await waitFor(() => expect(h.calls).toEqual([["remove", 3]]));
  });

  it("removes nothing when the confirm is declined", async () => {
    const ask = vi.fn(() => Promise.resolve(false));
    renderEditor("v2", ask);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove from assessment" })[0]);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(h.calls).toEqual([]);
  });

  it("adds from the bank with the same search arguments and optional marks", () => {
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: /Add from bank/ }));
    const panel = screen.getByRole("complementary", { name: "Add questions from the bank" });
    expect(h.bankArgs.at(-1)).toEqual({ search: "", exclude_assessment: 9, is_active: "true" });
    fireEvent.change(within(panel).getByRole("searchbox"), { target: { value: "fixture" } });
    expect(h.bankArgs.at(-1)).toEqual({ search: "fixture", exclude_assessment: 9, is_active: "true" });
    fireEvent.click(within(panel).getByRole("button", { name: "Add" }));
    expect(h.calls).toEqual([["add", { assessment: 9, question: 21, marks: undefined }]]);
    fireEvent.change(within(panel).getByRole("spinbutton", { name: "Marks" }), { target: { value: "4" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add" }));
    expect(h.calls.at(-1)).toEqual(["add", { assessment: 9, question: 21, marks: "4" }]);
  });

  it("a new question is saved to the bank, then linked to this assessment", async () => {
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: /New question/ }));
    const panel = screen.getByRole("complementary", { name: "New question" });
    fireEvent.change(within(panel).getAllByRole("textbox")[0], { target: { value: "Fixture fresh question" } });
    fireEvent.click(within(panel).getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.calls.map(([n]) => n)).toEqual(["save", "add"]));
    expect(h.calls[1]).toEqual(["add", { assessment: 9, question: 55 }]);
  });
});
