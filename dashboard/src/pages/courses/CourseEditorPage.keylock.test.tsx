import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Question } from "@/types";
import { ReadOnlyContext } from "@/lib/suspension";
import { QuestionItem } from "./CourseEditorPage";

/* The legacy course editor (courses/:courseId/legacy): a change the server refuses (e.g. the answer-key lock once
   students answered, 400 {"detail": …}) shows the server's message; the next success clears it.
   Made-up fixture data only. */
const h = vi.hoisted(() => {
  const calls: [string, unknown][] = [];
  return {
    calls,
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
  useCreateChoiceMutation: h.mutation("createChoice"),
  useUpdateChoiceMutation: h.mutation("updateChoice"),
  useDeleteChoiceMutation: h.mutation("deleteChoice"),
  useUploadQuestionImageMutation: h.mutation("uploadQuestionImage"),
}));

const LOCKED = "Fixture refusal: the answer key is locked";
const question = (extra: Record<string, unknown> = {}) => ({
  id: 5, assessment: 9, question_type: "MCQ", text: "Fixture question", image: null, order: 0, max_selections: null,
  choices: [
    { id: 51, question: 5, text: "Fixture choice A", is_correct: true, order: 0 },
    { id: 52, question: 5, text: "Fixture choice B", is_correct: false, order: 1 },
  ],
  ...extra,
}) as unknown as Question;

afterEach(() => { cleanup(); h.fail = null; h.calls.length = 0; });

function renderItem(q = question()) {
  const updateQuestion = h.mutation("updateQuestion")()[0];
  const onUpdate = vi.fn((data: Partial<Question>) => updateQuestion(data));
  render(<QuestionItem question={q} index={0} total={1} onUpdate={onUpdate} onDelete={() => {}} onMoveUp={() => {}} onMoveDown={() => {}} />);
  fireEvent.click(screen.getByText("Fixture question"));   // expand
  return onUpdate;
}
const buttonsOf = (text: string) => screen.getByText(text).parentElement!.querySelectorAll("button");

describe("legacy course editor: refused question changes", () => {
  it("a refused mark-correct shows the server's message; a success clears it", async () => {
    renderItem();
    expect(screen.queryByRole("alert")).toBeNull();
    h.fail = { status: 400, data: { detail: LOCKED } };
    fireEvent.click(buttonsOf("Fixture choice B")[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(LOCKED);
    expect(h.calls).toEqual([["updateChoice", { id: 52, is_correct: true }]]);

    h.fail = null;
    fireEvent.click(buttonsOf("Fixture choice B")[0]);   // the server accepts this one
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows a refused delete and a refused max-selections change too", async () => {
    const onUpdate = renderItem(question({ question_type: "MULTI_SELECT" }));
    h.fail = { status: 400, data: { detail: LOCKED } };
    fireEvent.click(buttonsOf("Fixture choice A")[1]);
    expect(await screen.findByRole("alert")).toHaveTextContent(LOCKED);
    expect(h.calls).toContainEqual(["deleteChoice", 51]);

    h.fail = null;
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    h.fail = { status: 400, data: { detail: LOCKED } };
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "3" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(LOCKED);
    expect(onUpdate).toHaveBeenLastCalledWith({ max_selections: 3 });
  });

  it("keeps a refused new choice's text in the box", async () => {
    renderItem();
    h.fail = { status: 400, data: { detail: LOCKED } };
    const box = screen.getByPlaceholderText(/./);
    fireEvent.change(box, { target: { value: "Fixture choice C" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByRole("alert")).toHaveTextContent(LOCKED);
    expect(box).toHaveValue("Fixture choice C");
  });
});

describe("legacy course editor: service paused", () => {
  const editChoice = (paused: boolean) => {
    render(
      <ReadOnlyContext.Provider value={paused}>
        <QuestionItem question={question()} index={0} total={1} onUpdate={vi.fn()} onDelete={() => {}} onMoveUp={() => {}} onMoveDown={() => {}} />
      </ReadOnlyContext.Provider>,
    );
    fireEvent.click(screen.getByText("Fixture question"));   // expand
    fireEvent.click(screen.getByText("Fixture choice A"));   // inline edit
    const input = screen.getByDisplayValue("Fixture choice A");
    fireEvent.change(input, { target: { value: "Fixture choice A2" } });
    fireEvent.blur(input);
  };

  it("leaving an edited choice saves it when not paused", () => {
    editChoice(false);
    expect(h.calls).toEqual([["updateChoice", { id: 51, text: "Fixture choice A2" }]]);
  });

  it("paused: leaving the edited choice (blur) closes the edit and saves nothing", () => {
    editChoice(true);
    expect(h.calls).toEqual([]);
    expect(screen.queryByDisplayValue("Fixture choice A2")).toBeNull();
  });
});

describe("legacy course editor: a question photo whose link has ended", () => {
  it("asks for the questions again and shows the fresh link; without one, a note", async () => {
    const renew = vi.fn(async () => "https://fixture.test/new.png");
    render(<QuestionItem question={question({ image: "https://fixture.test/old.png" })} index={0} total={1} renewPhoto={renew}
      onUpdate={() => ({ unwrap: () => Promise.resolve() })} onDelete={() => {}} onMoveUp={() => {}} onMoveDown={() => {}} />);
    fireEvent.click(screen.getByText("Fixture question"));
    const photo = () => document.querySelector("img");
    fireEvent.error(photo()!);
    await waitFor(() => expect(photo()).toHaveAttribute("src", "https://fixture.test/new.png"));
    fireEvent.error(photo()!);
    expect(await screen.findByRole("note")).toBeInTheDocument();
    expect(renew).toHaveBeenCalledTimes(1);
  });
});
