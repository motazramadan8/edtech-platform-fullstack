import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioCheckpoint } from "@/services/studioApi";
import { PreviewQuestion } from "./PreviewQuestion";
import { QuestionCard } from "./v2/QuestionCard";

/* The question's photo in "preview as student" and on the studio's question card. Made-up data only. */
vi.mock("@/lib/uiVersion", async (orig) => ({ ...(await orig()), useStaffTheme: () => ({ theme: "light" }) }));
afterEach(cleanup);

const checkpoint = (image_url: string | null) => ({
  id: 7, at_seconds: 20, on_wrong: "retry", feedback_correct: "", feedback_wrong: "", attempts: 0,
  question: { id: 3, question_type: "MCQ", text: "Pick one", max_selections: 1, image_url,
    choices: [{ id: 31, text: "A", is_correct: true, order: 0 }] },
}) as unknown as StudioCheckpoint;

describe.each([
  ["preview as student", (cp: StudioCheckpoint, renew: () => Promise<string>) => <PreviewQuestion checkpoint={cp} onDone={() => {}} renewPhoto={renew} />],
  ["the question card", (cp: StudioCheckpoint, renew: () => Promise<string>) => <QuestionCard checkpoint={cp} renewPhoto={renew} />],
])("%s", (_name, draw) => {
  it("shows the photo and renews a link that ended", async () => {
    const renew = vi.fn(async () => "https://fixture.test/new.png");
    render(draw(checkpoint("https://fixture.test/old.png"), renew));
    const photo = () => document.querySelector("img");
    expect(photo()).toHaveAttribute("src", "https://fixture.test/old.png");
    await act(async () => { fireEvent.error(photo()!); });
    expect(photo()).toHaveAttribute("src", "https://fixture.test/new.png");
  });

  it("names the photo by its description, or by the neutral text when there is none", () => {
    const cp = checkpoint("https://fixture.test/q.png");
    const { rerender } = render(draw(cp, async () => ""));
    expect(screen.getByRole("img", { name: "Picture for this question" })).toBeInTheDocument();
    rerender(draw({ ...cp, question: { ...cp.question, image_alt: "A red bus" } }, async () => ""));
    expect(screen.getByRole("img", { name: "A red bus" })).toBeInTheDocument();
  });

  it("draws no picture for a question without one", () => {
    render(draw(checkpoint(null), async () => ""));
    expect(screen.getByText("Pick one")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });
});
