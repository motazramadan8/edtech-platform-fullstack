import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { InteractiveLecturePlayer } from "./InteractiveLecturePlayer"

/* An in-video question comes up long after the lecture was opened: its photo link may have ended. The player then
   reads the list again. The video and the watermark are stood in for. */
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { dir: () => "ltr" } }), initReactI18next: { type: "3rdParty", init: () => {} } }))

const h = vi.hoisted(() => ({
  list: [] as unknown[],
  fresh: [] as unknown[],
  refetches: 0,
  onTime: (() => {}) as (now: number, control: { play: () => void; pause: () => void; seek: (t: number) => void }) => void,
}))
vi.mock("@/components/video/ProtectedPlayer", () => ({
  ProtectedPlayer: ({ interactive }: { interactive: { onTime: typeof h.onTime; onControl: (c: unknown) => void; overlay: ReactNode } }) => {
    h.onTime = interactive.onTime
    interactive.onControl(control)
    return <div>{interactive.overlay}</div>
  },
}))
vi.mock("@/services/interactiveApi", () => ({
  useGetLectureChaptersQuery: () => ({ data: [] }),
  useGetLectureCheckpointsQuery: () => ({
    data: h.list,
    isLoading: false,
    refetch: () => ({ unwrap: async () => { h.refetches += 1; return h.fresh } }),
  }),
  useAnswerCheckpointMutation: () => [vi.fn()],
}))

const checkpoint = (image: string) => ({
  id: 7, at_seconds: 20, on_wrong: "retry", completed: false, attempts: 0,
  question: { id: 3, question_type: "MCQ", text: "Pick one", image, max_selections: 1, choices: [{ id: 31, text: "A", order: 0 }] },
})
const control = { play: vi.fn(), pause: vi.fn(), seek: vi.fn() }
afterEach(() => { cleanup(); h.refetches = 0 })

function ask() {
  render(<InteractiveLecturePlayer courseId={1} lectureId={2} video={{} as never} watermark="Fixture" chaptersOn={false} questionsOn />)
  act(() => { h.onTime(19.8, control) })
  act(() => { h.onTime(20, control) })
  fireEvent.click(screen.getByRole("radio", { name: "A" }))
}

describe("in-video question photo", () => {
  it("reads the questions again for a fresh link and keeps the choice", async () => {
    h.list = [checkpoint("/p?old")]
    h.fresh = [checkpoint("/p?new")]
    ask()
    await act(async () => { fireEvent.error(document.querySelector("img")!) })
    expect(document.querySelector("img")!.getAttribute("src")).toBe("/p?new")
    expect(screen.getByRole("radio", { name: "A" })).toBeChecked()
    expect(h.refetches).toBe(1)
  })

  it("a question removed meanwhile releases the video", async () => {
    h.list = [checkpoint("/p?old")]
    h.fresh = []
    control.play.mockClear()
    ask()
    await act(async () => { fireEvent.error(document.querySelector("img")!) })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(control.play).toHaveBeenCalled()
  })
})
