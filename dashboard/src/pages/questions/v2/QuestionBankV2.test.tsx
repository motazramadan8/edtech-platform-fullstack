import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { BankQuestion } from "@/types/library";
import { QuestionBankPage, QuestionEditor } from "../QuestionBankPage";
import { QuestionForm } from "./QuestionForm";
import { currentSearch, LocationProbe, nextPage, pageOf, pager } from "@/test/pager";

/* The redesigned question bank (staff_ui_v2): the same list, topic, save and delete calls as the current page, the
   same per-action permissions, and the editor sends the same body as the current one. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  rows: [] as unknown[],
  total: undefined as number | undefined,
  listCalls: [] as unknown[],
  saves: [] as unknown[],
  topicsCreated: [] as unknown[],
  deletes: [] as unknown[],
  saveFail: null as unknown,
}));
vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig()),
  useListQuestionsQuery: (args: unknown) => {
    h.listCalls.push(args);
    return { data: { count: h.total ?? h.rows.length, page: (args as { page?: number }).page, next: null, previous: null, results: h.rows }, isLoading: false, isFetching: false };
  },
  useListTopicsQuery: () => ({ data: [{ id: 5, name: "Fixture topic", name_ar: "موضوع تجريبي", is_active: true }] }),
  useSaveQuestionMutation: () => [(arg: unknown) => {
    h.saves.push(arg);
    const failure = h.saveFail;
    return { unwrap: async () => { if (failure) throw failure; return { id: 99 }; } };
  }, { isLoading: false }],
  useCreateTopicMutation: () => [(name: string) => {
    h.topicsCreated.push(name);
    return { unwrap: async () => ({ id: 77, name }) };
  }],
  useDeleteQuestionMutation: () => [(id: number) => {
    h.deletes.push(id);
    return { unwrap: async () => undefined };
  }],
}));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => async () => true }));
// the AI Speaking Reviewer is a separate feature (its own tests): off here, as for a client without it
vi.mock("@/pages/speaking/useSpeakingEnabled", () => ({ useSpeakingEnabled: () => false }));
vi.mock("@/lib/flags", async (orig) => ({ ...(await orig<object>()), useFlag: () => false }));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1 data-testid="v1-topbar">{title}</h1> }));

const q = (id: number, extra: Partial<BankQuestion> = {}): BankQuestion => ({
  id, question_type: "MCQ", text: `Fixture question ${id}`, image_url: null, topic: 5, topic_name: "Fixture topic",
  difficulty: "MEDIUM", default_marks: "1.00", expected_time_seconds: null, max_selections: null, is_active: true,
  choices: [{ id: 1, text: "Fixture A", is_correct: true, order: 0 }, { id: 2, text: "Fixture B", is_correct: false, order: 1 }],
  issues: [], usage_count: 2, can_edit: true, ...extra,
});

const ALL: StaffMe = {
  id: 2, full_name: "Fixture Teacher", is_superuser: false, can_manage_staff: false, roles: ["Teacher"],
  permissions: ["courses.view_question", "courses.add_question", "courses.change_question", "courses.delete_question"],
};
const VIEW_ONLY: StaffMe = { ...ALL, permissions: ["courses.view_question"] };

afterEach(() => { cleanup(); h.me = undefined; h.rows = []; h.total = undefined; h.listCalls = []; h.saves = []; h.topicsCreated = []; h.deletes = []; h.saveFail = null; });

function renderBank(version: UiVersion = "v2", me: StaffMe = ALL) {
  h.me = me;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter><QuestionBankPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

const screenRoot = () => document.querySelector('[data-screen="question-bank-v2"]') as HTMLElement | null;

describe("QuestionBankPage switch", () => {
  it("draws the current page when staff_ui_v2 is off", () => {
    h.rows = [q(1)];
    renderBank("v1");
    expect(screen.getByTestId("v1-topbar")).toBeInTheDocument();
    expect(screenRoot()).toBeNull();
  });

  it("draws the redesigned page for v2, and neither while the config loads", () => {
    renderBank("loading");
    expect(screen.queryByTestId("v1-topbar")).toBeNull();
    expect(screenRoot()).toBeNull();
    cleanup();
    renderBank("v2");
    expect(screenRoot()).not.toBeNull();
    expect(screen.queryByTestId("v1-topbar")).toBeNull();
  });
});

describe("the redesigned question bank", () => {
  it("lists questions in a kit table and filters with the same query arguments as the current page", () => {
    h.rows = [q(1), q(2, { issues: ["Fixture issue"] })];
    renderBank();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Fixture question 1")).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(h.listCalls.at(-1)).toEqual({ page: 1 });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "verb" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Type" }), { target: { value: "MCQ" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Difficulty" }), { target: { value: "HARD" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Topic" }), { target: { value: "5" } });
    expect(h.listCalls.at(-1)).toEqual({ search: "verb", question_type: "MCQ", difficulty: "HARD", topic: "5", page: 1 });
  });

  it("shows the empty state when nothing matches", () => {
    renderBank();
    expect(screen.getByText("No questions match.")).toBeInTheDocument();
  });

  it("keeps every per-action permission: add, change and delete", () => {
    h.rows = [q(1), q(2, { can_edit: false })];
    renderBank("v2", VIEW_ONLY);
    expect(screen.queryByRole("button", { name: /New question/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    cleanup();
    renderBank("v2", ALL);
    expect(screen.getByRole("button", { name: /New question/ })).toBeInTheDocument();
    const [edit1, edit2] = screen.getAllByRole("button", { name: "Edit" });
    const [del1, del2] = screen.getAllByRole("button", { name: "Delete" });
    expect(edit1).toBeEnabled();
    expect(del1).toBeEnabled();
    // a question the server marks can_edit = false stays read-only, as today
    expect(edit2).toBeDisabled();
    expect(del2).toBeDisabled();
  });

  it("deletes through the same mutation after the confirmation", async () => {
    h.rows = [q(1)];
    renderBank();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.deletes).toEqual([1]));
  });

  it("opens the editor in the inspector for a new or an existing question", () => {
    h.rows = [q(1)];
    renderBank();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const panel = screen.getByRole("complementary", { name: "Edit question" });
    expect(within(panel).getByDisplayValue("Fixture question 1")).toBeInTheDocument();
    expect(within(panel).getByText(/Used in 2 assessments/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New question/ }));
    expect(screen.getByRole("complementary", { name: "New question" })).toBeInTheDocument();
  });
});

/** Fill an editor the same way in both versions, save, and return what reached the mutations. */
async function fillAndSave(kind: "v1" | "v2", question: BankQuestion | null) {
  h.me = ALL;
  h.saves = [];
  h.topicsCreated = [];
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      {kind === "v1" ? <QuestionEditor question={question} onClose={onClose} /> : <QuestionForm question={question} onClose={onClose} />}
    </MemoryRouter>,
  );
  const boxes = screen.getAllByRole("textbox");
  fireEvent.change(boxes[0], { target: { value: "Fixture edited text" } }); // the question text
  const choiceInputs = boxes.slice(2); // after the text and "new topic"
  fireEvent.change(choiceInputs[1], { target: { value: "Fixture other" } });
  fireEvent.click(screen.getAllByRole("radio")[1]);
  fireEvent.change(boxes[1], { target: { value: "Fixture new topic" } });
  const spins = screen.getAllByRole("spinbutton");
  fireEvent.change(spins[0], { target: { value: "2.5" } });
  fireEvent.change(spins[1], { target: { value: "45" } });
  fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const out = { saves: h.saves, topics: h.topicsCreated };
  cleanup();
  return out;
}

describe("the redesigned editor saves exactly like the current one", () => {
  it("a new question: same topic call, same body", async () => {
    const v1 = await fillAndSave("v1", null);
    const v2 = await fillAndSave("v2", null);
    expect(v1.saves).toHaveLength(1);
    expect(v1.topics).toEqual(["Fixture new topic"]);
    expect(v1.saves[0]).toMatchObject({ body: { text: "Fixture edited text", default_marks: "2.5", expected_time_seconds: 45, topic: 77 } });
    expect(v2).toEqual(v1);
  });

  it("an existing question: same id, same body", async () => {
    const v1 = await fillAndSave("v1", q(3));
    const v2 = await fillAndSave("v2", q(3));
    expect((v1.saves[0] as { id: number }).id).toBe(3);
    expect(v2).toEqual(v1);
  });

  it("switching to true/false gives the same two choices", async () => {
    const pick = async (kind: "v1" | "v2") => {
      const onClose = vi.fn();
      h.saves = [];
      render(<MemoryRouter>{kind === "v1" ? <QuestionEditor question={null} onClose={onClose} /> : <QuestionForm question={null} onClose={onClose} />}</MemoryRouter>);
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "TRUE_FALSE" } });
      fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      const saves = h.saves;
      cleanup();
      return saves;
    };
    expect(await pick("v2")).toEqual(await pick("v1"));
  });
});

describe("a save the server refuses", () => {
  it("shows the server's message in both editors and keeps the editor open (e.g. the question-shape lock)", async () => {
    const refusal = "Fixture refusal: the type of an answered question is locked";
    for (const kind of ["v1", "v2"] as const) {
      h.me = ALL;
      h.saveFail = { status: 400, data: { detail: refusal } };
      const onClose = vi.fn();
      render(<MemoryRouter>{kind === "v1" ? <QuestionEditor question={q(3)} onClose={onClose} /> : <QuestionForm question={q(3)} onClose={onClose} />}</MemoryRouter>);
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "MULTI_SELECT" } });
      fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
      expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
      expect(onClose).not.toHaveBeenCalled();
      expect(h.saves).toEqual([expect.objectContaining({ id: 3, body: expect.objectContaining({ question_type: "MULTI_SELECT" }) })]);
      cleanup();
      h.saves = [];
    }
  });
});

describe("question bank v2: server pagination (demo feedback G)", () => {
  it("the pager asks for page 2 (kept in the URL); a filter goes back to page 1", () => {
    h.rows = [q(1), q(2)];
    h.total = 45;
    renderBank();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(h.listCalls.at(-1)).toEqual({ page: 2 });
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("combobox", { name: "Difficulty" }), { target: { value: "HARD" } });
    expect(h.listCalls.at(-1)).toEqual({ difficulty: "HARD", page: 1 });
    nextPage();
    expect(pageOf(h.listCalls.at(-1))).toBe(2);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "verb" } });
    expect(pageOf(h.listCalls.at(-1))).toBe(1);
    expect(currentSearch().get("page")).toBeNull();
  });
});
