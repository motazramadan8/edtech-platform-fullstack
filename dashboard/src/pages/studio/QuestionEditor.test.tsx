import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { QuestionEditor } from "./QuestionEditor";

/* "+ New question" in the studio's Add question window: writes a question into the bank (the bank's own editor)
   and selects it for this video question. Shown only while lecture_studio is on and with courses.add_question. */
const h = vi.hoisted(() => ({
  features: [] as string[],
  me: undefined as unknown,
  saveQuestion: vi.fn(),
  createCheckpoint: vi.fn(),
  data: {
    useListQuestionsQuery: { count: 1, results: [{ id: 5, question_type: "TRUE_FALSE", text: "An existing bank question" }] },
    useListTopicsQuery: [],
  } as Record<string, unknown>,
}));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/libraryApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), h.data, { useSaveQuestionMutation: h.saveQuestion }));
vi.mock("@/services/studioApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), {}, { useCreateStudioCheckpointMutation: h.createCheckpoint }));

const staff = (permissions: string[]): StaffMe => ({ id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"], permissions });
const STUDIO_STAFF = ["courses.view_lecture", "courses.change_lecture", "courses.view_question"];

afterEach(() => { cleanup(); vi.clearAllMocks(); h.features = []; h.me = undefined; });

function renderEditor(features: string[], permissions: string[]) {
  h.features = features;
  h.me = staff(permissions);
  return render(<QuestionEditor lectureId={4} at={30} checkpoint={null} duration={180} onClose={() => {}} />);
}
const newQuestionButton = () => screen.queryByRole("button", { name: /New question/ });
const dialogTitled = (title: string) => screen.getAllByRole("dialog").find((d) => within(d).queryByRole("heading", { name: title }))!;

describe("studio Add question: + New question", () => {
  it("is absent while lecture_studio is off", () => {
    renderEditor(["lecture_studio"], [...STUDIO_STAFF, "courses.add_question"]); // control
    expect(newQuestionButton()).not.toBeNull();
    cleanup();

    renderEditor(["lecture_chapters", "interactive_questions"], [...STUDIO_STAFF, "courses.add_question"]);
    expect(newQuestionButton()).toBeNull();
  });

  it("is hidden without courses.add_question while lecture_studio is on", () => {
    renderEditor(["lecture_studio"], STUDIO_STAFF);
    expect(newQuestionButton()).toBeNull();
    cleanup();

    renderEditor(["lecture_studio"], [...STUDIO_STAFF, "courses.add_question"]);
    expect(newQuestionButton()).not.toBeNull();
  });

  it("saves the new question to the bank and selects it for this video question", async () => {
    h.saveQuestion.mockImplementation(() => ({ unwrap: async () => ({ id: 99, question_type: "MCQ", text: "Which is correct?" }) }));
    h.createCheckpoint.mockImplementation(() => ({ unwrap: async () => ({}) }));
    renderEditor(["lecture_studio"], [...STUDIO_STAFF, "courses.add_question"]);

    fireEvent.click(newQuestionButton()!);
    const bank = dialogTitled("New question");
    fireEvent.change(within(bank).getAllByRole("textbox")[0], { target: { value: "Which is correct?" } });
    await act(async () => { fireEvent.click(within(bank).getByRole("button", { name: "Save question" })); });

    // written to the bank through the bank's own API (a new question: no id)
    expect(h.saveQuestion).toHaveBeenCalledTimes(1);
    expect(h.saveQuestion.mock.calls[0][0]).toMatchObject({ id: undefined, body: { question_type: "MCQ", text: "Which is correct?" } });
    // the bank window closed and the new question is the one picked
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(dialogTitled("Add question")).getByText("Which is correct?")).toBeInTheDocument();

    await act(async () => { fireEvent.click(within(dialogTitled("Add question")).getByRole("button", { name: "Save question" })); });
    expect(h.createCheckpoint).toHaveBeenCalledWith({ id: 4, body: expect.objectContaining({ question: 99, at_seconds: 30 }) });
  });

  it("shows the server's words when the save is refused, not its code", async () => {
    h.saveQuestion.mockImplementation(() => ({ unwrap: async () => ({ id: 99, question_type: "MCQ", text: "Which is correct?" }) }));
    h.createCheckpoint.mockImplementation(() => ({ unwrap: () => Promise.reject({ status: 400, data: { code: "question_in_assessment", detail: "Fixture refusal" } }) }));
    renderEditor(["lecture_studio"], [...STUDIO_STAFF, "courses.add_question"]);
    fireEvent.click(newQuestionButton()!);
    const bank = dialogTitled("New question");
    fireEvent.change(within(bank).getAllByRole("textbox")[0], { target: { value: "Which is correct?" } });
    await act(async () => { fireEvent.click(within(bank).getByRole("button", { name: "Save question" })); });
    await act(async () => { fireEvent.click(within(dialogTitled("Add question")).getByRole("button", { name: "Save question" })); });
    expect(screen.getByText("Fixture refusal")).toBeInTheDocument();
    expect(screen.queryByText(/question_in_assessment/)).toBeNull();
  });
});
