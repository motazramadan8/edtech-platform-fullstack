import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadOnlyContext } from "@/lib/suspension";
import type { BankQuestion } from "@/types/library";
import type { StudioCheckpoint } from "@/services/studioApi";
import { QuestionInspector } from "@/pages/studio/v2/QuestionInspector";
import { QuestionForm } from "./QuestionForm";
import { QuestionImageField } from "./QuestionImageField";
import { NO_IMAGE_CHANGE, type ImageChange } from "./imageChange";
import { useState } from "react";

vi.mock("@/pages/speaking/useSpeakingEnabled", () => ({ useSpeakingEnabled: () => false }));

/* The question photo in the staff editors: choose, preview, remove, the type / size check, the API's own message, and
   read-only. A question without a photo change saves with exactly the one call it always made. Made-up data only. */
const h = vi.hoisted(() => ({ saves: [] as { id?: number; body: unknown }[], fail: null as unknown, failImage: null as unknown, reads: [] as number[], fresh: null as string | null }));
vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig()),
  useListTopicsQuery: () => ({ data: [] }),
  useLazyGetQuestionQuery: () => [(id: number) => { h.reads.push(id); return { unwrap: async () => ({ id, image_url: h.fresh }) }; }],
  useCreateTopicMutation: () => [async () => ({ unwrap: async () => ({ id: 1 }) })],
  useSaveQuestionMutation: () => [(arg: { id?: number; body: unknown }) => {
    h.saves.push(arg);
    const failure = arg.body instanceof FormData ? h.failImage : h.fail;
    return { unwrap: async () => { if (failure) throw failure; return { id: arg.id ?? 99, image_url: null }; } };
  }, { isLoading: false }],
}));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:fixture-preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); h.saves = []; h.fail = null; h.failImage = null; h.reads = []; h.fresh = null; });

const png = (name = "photo.png", type = "image/png", size = 10) => new File([new Uint8Array(size)], name, { type });
const altBox = () => screen.queryByRole("textbox", { name: /Photo description/ }) as HTMLInputElement | null;
const input = () => screen.getByTestId("question-image-input") as HTMLInputElement;

function Harness({ url = null, error = null, paused = false }: { url?: string | null; error?: string | null; paused?: boolean }) {
  const [change, setChange] = useState<ImageChange>(NO_IMAGE_CHANGE);
  const [alt, setAlt] = useState("");
  return (
    <ReadOnlyContext.Provider value={paused}>
      <QuestionImageField url={url} change={change} onChange={setChange} alt={alt} onAlt={setAlt} error={error} />
    </ReadOnlyContext.Provider>
  );
}

describe("QuestionImageField", () => {
  it("chooses a photo and previews it, with the type and size hint", () => {
    render(<Harness />);
    expect(screen.getByText(/JPG, PNG, WEBP or GIF, up to 8 MB/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.change(input(), { target: { files: [png("cat.png")] } });
    expect(screen.getByRole("img")).toHaveAttribute("src", "blob:fixture-preview");
    expect(screen.getByText(/cat\.png/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Replace photo/ })).toBeInTheDocument();
  });

  it("removes the photo", () => {
    render(<Harness url="https://fixture.test/q.png" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://fixture.test/q.png");
    fireEvent.click(screen.getByRole("button", { name: /Remove photo/ }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });

  it("refuses a wrong type or a too-large file before sending it", () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { files: [png("doc.pdf", "application/pdf")] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/not a supported photo/);
    fireEvent.change(input(), { target: { files: [png("big.png", "image/png", 9 * 1024 * 1024)] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/larger than 8 MB/);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows the API's message", () => {
    render(<Harness error="The file is not a valid image." />);
    expect(screen.getByRole("alert")).toHaveTextContent("The file is not a valid image.");
  });

  it("offers the description only with a photo, warns about the answer, and forgets it with the photo", () => {
    render(<Harness />);
    expect(altBox()).toBeNull();
    fireEvent.change(input(), { target: { files: [png()] } });
    expect(screen.getByText(/without giving the answer away/)).toBeInTheDocument();
    expect(altBox()).toHaveAttribute("maxlength", "200");
    fireEvent.change(altBox()!, { target: { value: "A red bus" } });
    fireEvent.click(screen.getByRole("button", { name: /Remove photo/ }));
    expect(altBox()).toBeNull();
    fireEvent.change(input(), { target: { files: [png()] } });
    expect(altBox()).toHaveValue("");
  });

  it("is disabled while the service is paused", () => {
    render(<Harness url="https://fixture.test/q.png" paused />);
    for (const name of [/Replace photo/, /Remove photo/]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
    }
  });
});

const bankQuestion = (extra: Partial<BankQuestion> = {}): BankQuestion => ({
  id: 3, question_type: "MCQ", text: "Fixture question", image_url: "https://fixture.test/q.png", topic: null, topic_name: null,
  difficulty: "MEDIUM", default_marks: "1.00", expected_time_seconds: null, max_selections: null, is_active: true,
  choices: [{ id: 1, text: "A", is_correct: true, order: 0 }, { id: 2, text: "B", is_correct: false, order: 1 }],
  issues: [], usage_count: 1, can_edit: true, ...extra,
});

describe("QuestionForm photo", () => {
  const draw = (q: BankQuestion | null, onClose = vi.fn()) => render(<MemoryRouter><QuestionForm question={q} onClose={onClose} /></MemoryRouter>);

  it("a new photo is sent after the question, as a multipart request of its own", async () => {
    const onClose = vi.fn();
    draw(bankQuestion({ image_url: null }), onClose);
    const file = png();
    fireEvent.change(input(), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.saves).toHaveLength(2);
    expect(h.saves[0].body).not.toBeInstanceOf(FormData);
    expect(h.saves[0].body).not.toHaveProperty("image");
    const body = h.saves[1].body as FormData;
    expect(h.saves[1].id).toBe(3);
    expect(body.get("image")).toBe(file);
  });

  it("removing the photo sends an empty image", async () => {
    const onClose = vi.fn();
    draw(bankQuestion(), onClose);
    fireEvent.click(screen.getByRole("button", { name: /Remove photo/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((h.saves[1].body as FormData).get("image")).toBe("");
  });

  it("a new photo brings its description in the same request, trimmed; the question's call has none", async () => {
    const onClose = vi.fn();
    draw(bankQuestion({ image_url: null }), onClose);
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.change(altBox()!, { target: { value: " A red bus " } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.saves[0].body).not.toHaveProperty("image_alt");
    expect([...(h.saves[1].body as FormData).keys()]).toEqual(["image", "image_alt"]);
    expect((h.saves[1].body as FormData).get("image_alt")).toBe("A red bus");
  });

  it("a changed description of the saved photo goes with the question", async () => {
    const onClose = vi.fn();
    draw({ ...bankQuestion(), image_alt: "A bus" }, onClose);
    fireEvent.change(altBox()!, { target: { value: " A red bus " } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.saves).toHaveLength(1);
    expect(h.saves[0].body).toMatchObject({ image_alt: "A red bus" });
  });

  it("another photo does not keep the old one's description; choosing again before saving keeps what was typed", async () => {
    const onClose = vi.fn();
    draw({ ...bankQuestion(), image_alt: "The old answer" }, onClose);
    expect(altBox()!).toHaveValue("The old answer");
    fireEvent.change(input(), { target: { files: [png()] } });
    expect(altBox()!).toHaveValue("");
    fireEvent.change(altBox()!, { target: { value: "A red bus" } });
    fireEvent.change(input(), { target: { files: [png()] } });
    expect(altBox()!).toHaveValue("A red bus");
    fireEvent.change(altBox()!, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((h.saves[1].body as FormData).get("image_alt")).toBe("");
  });

  it("a description emptied after a refused photo is sent again, not left as first saved", async () => {
    h.failImage = { status: 400, data: { image: ["Refused."] } };
    draw(bankQuestion({ image_url: null }));
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.change(altBox()!, { target: { value: "A red bus" } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await screen.findByText("Refused.");
    fireEvent.change(altBox()!, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.saves).toHaveLength(4));
    expect(h.saves[0].body).not.toHaveProperty("image_alt");   // nothing of it was saved without the photo
    expect((h.saves[3].body as FormData).get("image_alt")).toBe("");
  });

  it("without a photo change the save is the one call it always was", async () => {
    const onClose = vi.fn();
    draw(bankQuestion(), onClose);
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.saves).toHaveLength(1);
    expect(h.saves[0].body).not.toBeInstanceOf(FormData);
    expect(h.saves[0].body).not.toHaveProperty("image_alt");
  });

  it("keeps the editor open with the API's photo message, and a retry does not create the question twice", async () => {
    const onClose = vi.fn();
    h.failImage = { status: 400, data: { image: ["The file is not a valid image."] } };
    draw(null, onClose);
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    expect(await screen.findByText("The file is not a valid image.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    h.failImage = null;
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.saves.map((s) => s.id)).toEqual([undefined, 99, 99, 99]);
  });
});

describe("Studio question inspector photo", () => {
  const cp = (image_url: string | null): StudioCheckpoint => ({
    id: 1, at_seconds: 30, on_wrong: "retry", is_active: true, past_end: false, feedback_correct: "", feedback_wrong: "", attempts: 0,
    question: { id: 7, question_type: "MCQ", text: "Fixture", max_selections: null, image_url, choices: [
      { id: 1, text: "A", order: 0, is_correct: true }, { id: 2, text: "B", order: 1, is_correct: false }] },
  } as StudioCheckpoint);

  it("saves a photo alone with the image call only, and refreshes the lecture", async () => {
    const onSaved = vi.fn();
    render(<QuestionInspector checkpoint={cp(null)} canEdit canEditQuestion onEdit={vi.fn()} onRemove={vi.fn()} onJump={vi.fn()} onQuestionSaved={onSaved} />);
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.saves).toHaveLength(1);
    expect(h.saves[0].id).toBe(7);
    expect(h.saves[0].body).toBeInstanceOf(FormData);
  });

  it("keeps unsaved text when a refetch brings a new signed address for the same photo", () => {
    const props = { canEdit: true, canEditQuestion: true, onEdit: vi.fn(), onRemove: vi.fn(), onJump: vi.fn(), onQuestionSaved: vi.fn() };
    const { rerender } = render(<QuestionInspector checkpoint={cp("https://fixture.test/q.png?token=1")} {...props} />);
    fireEvent.change(screen.getByDisplayValue("Fixture"), { target: { value: "Not saved yet" } });
    rerender(<QuestionInspector checkpoint={cp("https://fixture.test/q.png?token=2")} {...props} />);
    expect(screen.getByDisplayValue("Not saved yet")).toBeTruthy();
  });

  const drawPanel = (checkpoint: StudioCheckpoint, canEditQuestion = true) => render(<QuestionInspector checkpoint={checkpoint}
    canEdit canEditQuestion={canEditQuestion} onEdit={vi.fn()} onRemove={vi.fn()} onJump={vi.fn()} onQuestionSaved={vi.fn()} />);
  const described = (image_url: string | null, image_alt: string) => {
    const c = cp(image_url);
    return { ...c, question: { ...c.question, image_alt } };
  };

  it("a changed description alone is one JSON call without the text and the choices; Reset brings the saved one back", async () => {
    drawPanel(described("https://fixture.test/q.png", "A bus"));
    fireEvent.change(altBox()!, { target: { value: "Something else" } });
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(altBox()).toHaveValue("A bus");
    fireEvent.change(altBox()!, { target: { value: "A red bus " } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.saves).toEqual([{ id: 7, body: { image_alt: "A red bus" } }]));
  });

  it("removing the photo is the photo call alone (the server clears the description)", async () => {
    drawPanel(described("https://fixture.test/q.png", "A bus"));
    fireEvent.click(screen.getByRole("button", { name: /Remove photo/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.saves).toHaveLength(1));
    expect(h.saves[0].body).toBeInstanceOf(FormData);
  });

  it("a refused photo saves no description: emptied and sent again it is empty, and Undo shows what the server has", async () => {
    h.failImage = { status: 400, data: { image: ["Refused."] } };
    drawPanel(described("https://fixture.test/q.png", "A bus"));
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.change(altBox()!, { target: { value: "It is the answer" } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await screen.findByText("Refused.");
    fireEvent.change(altBox()!, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.saves).toHaveLength(2));
    expect(h.saves.map((s) => (s.body as FormData).get("image_alt"))).toEqual(["It is the answer", ""]);
    await screen.findByText("Refused.");
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(altBox()).toHaveValue("A bus");
    expect(h.saves).toHaveLength(2);
  });

  it("the read-only panel names the photo by its description, or by the neutral text", () => {
    drawPanel(described("https://fixture.test/q.png", "A bus"), false);
    expect(screen.getByRole("img", { name: "A bus" })).toBeInTheDocument();
    cleanup();
    drawPanel(cp("https://fixture.test/q.png"), false);
    expect(screen.getByRole("img", { name: "Question image" })).toBeInTheDocument();
  });

  it("text changed + photo upload fails: the error and the chosen file stay visible, the lecture is not refetched", async () => {
    h.failImage = { status: 400, data: { image: ["الملف ليس صورة."] } };
    const onSaved = vi.fn();
    render(<QuestionInspector checkpoint={cp(null)} canEdit canEditQuestion onEdit={vi.fn()} onRemove={vi.fn()} onJump={vi.fn()} onQuestionSaved={onSaved} />);
    fireEvent.change(screen.getByDisplayValue("Fixture"), { target: { value: "Fixture edited" } });
    fireEvent.change(input(), { target: { files: [png()] } });
    fireEvent.click(screen.getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(h.saves).toHaveLength(2));
    expect(onSaved).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/الملف ليس صورة/)).length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue("Fixture edited")).toBeTruthy();
  });
});

describe("a saved photo whose link has ended (bank form and studio panel)", () => {
  const field = () => render(<QuestionImageField questionId={5} url="https://fixture.test/old.png" change={NO_IMAGE_CHANGE} onChange={() => {}} alt="" onAlt={() => {}} />);
  const fail = () => act(async () => { fireEvent.error(screen.getByRole("img")); });

  it("reads the question again for a fresh link", async () => {
    h.fresh = "https://fixture.test/new.png";
    field();
    await fail();
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://fixture.test/new.png");
    expect(h.reads).toEqual([5]);
  });

  it("a photo that cannot be had leaves a note, and it can still be replaced or removed", async () => {
    field();
    await fail();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent("couldn't be loaded");
    expect(screen.getByRole("button", { name: /Replace photo/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Remove photo/ })).toBeEnabled();
  });
});
