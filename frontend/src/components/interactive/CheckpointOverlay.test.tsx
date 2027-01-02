import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LectureCheckpoint } from "@/services/interactiveApi"
import { CheckpointOverlay, type SubmitResult } from "./CheckpointOverlay"

/* The in-video question box. Safe behaviour when the server refuses the answer (PR #41 review NOTE 5):
   - 403 / 404: this viewer cannot answer this question (not a student with access, or the question was removed or
     switched off). The box says so and offers Continue, which releases the question for this viewing only
     (nothing is recorded as answered; the player reloads the list). The answer is never shown.
   - 429, network or server errors: the question stays, and the student can submit again. */

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { dir: () => "ltr" } }) }))

const checkpoint: LectureCheckpoint = {
  id: 7, at_seconds: 20, on_wrong: "retry", completed: false, attempts: 0,
  question: { id: 3, question_type: "MCQ", text: "Pick one", image: null, max_selections: 1,
    choices: [{ id: 31, text: "A", order: 0 }, { id: 32, text: "B", order: 1 }] },
}

function setup(result: SubmitResult) {
  const onSubmit = vi.fn(async () => result)
  const onDone = vi.fn()
  render(<CheckpointOverlay checkpoint={checkpoint} onSubmit={onSubmit} onDone={onDone} />)
  return { onSubmit, onDone }
}

async function answer() {
  fireEvent.click(screen.getByRole("radio", { name: "A" }))
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "interactive.submit" })) })
}

afterEach(cleanup)

describe("CheckpointOverlay when the server refuses", () => {
  for (const status of [403, 404]) {
    it(`${status}: explains and lets the viewer continue (never stuck)`, async () => {
      const { onDone } = setup({ ok: false, status })
      await answer()
      expect(screen.getByRole("alert").textContent).toBe("interactive.unavailable")
      expect(onDone).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "interactive.continue" }))
      expect(onDone).toHaveBeenCalledWith({ unavailable: true })
      expect(screen.queryByLabelText("interactive.correctAnswer")).toBeNull()   // no answer revealed
    })
  }

  for (const [status, message] of [[429, "interactive.tooMany"], [500, "interactive.submitError"], [0, "interactive.submitError"]] as const) {
    it(`${status}: keeps the question so the student can answer again`, async () => {
      const { onSubmit, onDone } = setup({ ok: false, status })
      await answer()
      expect(screen.getByRole("alert").textContent).toBe(message)
      expect(screen.queryByRole("button", { name: "interactive.continue" })).toBeNull()
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "interactive.submit" })) })
      expect(onSubmit).toHaveBeenCalledTimes(2)
      expect(onDone).not.toHaveBeenCalled()
    })
  }

  it("409 (already completed elsewhere) moves on at once", async () => {
    const { onDone } = setup({ ok: false, status: 409 })
    await answer()
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})

describe("CheckpointOverlay photo", () => {
  const withPhoto = { ...checkpoint, question: { ...checkpoint.question, image: "/p?old" } }
  const photo = () => document.querySelector("img")

  it("is named by its description, or by the neutral text when staff wrote none", () => {
    const { rerender } = render(<CheckpointOverlay checkpoint={withPhoto} onSubmit={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByRole("img", { name: "quiz.questionImage" })).toBeInTheDocument()
    rerender(<CheckpointOverlay checkpoint={{ ...withPhoto, question: { ...withPhoto.question, image_alt: "A red bus" } }} onSubmit={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByRole("img", { name: "A red bus" })).toBeInTheDocument()
  })

  it("a link that ended is renewed; what was chosen stays", async () => {
    render(<CheckpointOverlay checkpoint={withPhoto} onSubmit={vi.fn()} onDone={vi.fn()} renewPhoto={async () => "/p?new"} />)
    fireEvent.click(screen.getByRole("radio", { name: "A" }))
    await act(async () => { fireEvent.error(photo()!) })
    expect(photo()!.getAttribute("src")).toBe("/p?new")
    expect(screen.getByRole("radio", { name: "A" })).toBeChecked()
  })

  it("a photo that cannot be had leaves a note, and the question is still answered", async () => {
    const onSubmit = vi.fn(async (): Promise<SubmitResult> => ({ ok: false, status: 409 }))
    render(<CheckpointOverlay checkpoint={withPhoto} onSubmit={onSubmit} onDone={vi.fn()} renewPhoto={async () => null} />)
    await act(async () => { fireEvent.error(photo()!) })
    expect(screen.getByRole("note")).toHaveTextContent("quiz.photoFailed")
    expect(photo()).toBeNull()
    await answer()
    expect(onSubmit).toHaveBeenCalledWith({ selected_choice_ids: [31], text_answer: "" })
  })
})
