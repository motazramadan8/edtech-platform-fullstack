import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { QuestionPhoto } from "./QuestionPhoto"

/* A photo's link ends; the question may be shown after that. Made-up addresses only. */
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
afterEach(cleanup)

const img = () => screen.queryByRole("img", { name: "photo" }) as HTMLImageElement | null
const fail = () => act(async () => { fireEvent.error(img()!) })
const show = (renew?: () => Promise<string | null | undefined>) => render(<QuestionPhoto src="/p?old" alt="photo" renew={renew} />)

describe("QuestionPhoto", () => {
  it("asks once for a fresh link and shows it", async () => {
    const renew = vi.fn(async () => "/p?new")
    show(renew)
    await fail()
    expect(img()!.getAttribute("src")).toBe("/p?new")
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it("a fresh link that fails too ends in a note: no broken picture, no loop", async () => {
    let n = 0
    const renew = vi.fn(async () => `/p?${++n}`)
    show(renew)
    await fail()
    await fail()
    expect(img()).toBeNull()
    expect(screen.getByRole("note")).toHaveTextContent("quiz.photoFailed")
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["the ask fails", () => Promise.reject(new Error("offline"))],
    ["there is no link any more", async () => null],
  ])("%s: the note", async (_name, renew) => {
    show(renew)
    await fail()
    expect(screen.getByRole("note")).toBeInTheDocument()
    expect(img()).toBeNull()
  })

  it("after a fresh link loaded, a later end is renewed again", async () => {
    let n = 0
    const renew = vi.fn(async () => `/p?${++n}`)
    show(renew)
    await fail()
    fireEvent.load(img()!)
    await fail()
    expect(img()!.getAttribute("src")).toBe("/p?2")
  })

  it("a newer link from the page replaces the note, and a page that renews its own data does not loop", async () => {
    const renew = vi.fn(async () => "/p?new")
    const view = show(renew)
    await fail()
    view.rerender(<QuestionPhoto src="/p?newer" alt="photo" renew={renew} />)
    await fail()
    expect(screen.getByRole("note")).toBeInTheDocument()
    expect(renew).toHaveBeenCalledTimes(1)
    view.rerender(<QuestionPhoto src="/p?again" alt="photo" renew={renew} />)
    expect(img()!.getAttribute("src")).toBe("/p?again")
  })
})
