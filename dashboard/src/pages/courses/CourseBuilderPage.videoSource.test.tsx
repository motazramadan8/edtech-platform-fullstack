import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddDialog } from "./CourseBuilderPage";

/* Lecture video sources are YouTube (or another https link) and uploads; Vimeo is no longer one. The new-lecture
   window offers upload / link / none, its link label no longer names Vimeo, and a Vimeo link is refused before
   anything is sent (the server refuses it too: backend courses.tests.VimeoRetiredTests). */
const h = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/services/libraryApi", async (orig) =>
  (await import("@/test/apiStubs")).stubHooks(await orig(), {}, { useCreateLibraryItemMutation: h.create }));
vi.mock("@/services/coursesApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));

afterEach(() => { cleanup(); h.create.mockReset(); });

function openNewLecture() {
  const store = configureStore({ reducer: { none: () => 0 } });
  render(<Provider store={store}><AddDialog container={{ course: 3, label: "Course" }} onClose={() => {}} /></Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Lecture" }));
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Lesson one" } });
}

describe("new lecture: video source", () => {
  it("offers upload, a YouTube / https link, or no video; nothing names Vimeo", () => {
    openNewLecture();
    const picker = screen.getByRole("tablist");
    expect(within(picker).getAllByRole("tab").map((b) => b.textContent?.trim())).toEqual(["Upload video", "Video link", "No video yet"]);
    fireEvent.click(within(picker).getByRole("tab", { name: "Video link" }));
    expect(screen.getByText("Video link (YouTube / https)")).toBeInTheDocument();
    expect(screen.getByRole("dialog").textContent).not.toMatch(/vimeo/i);
  });

  it("refuses a Vimeo link without sending it", () => {
    openNewLecture();
    fireEvent.click(screen.getByRole("tab", { name: "Video link" }));
    fireEvent.change(screen.getByPlaceholderText(/youtube\.com/), { target: { value: "https://vimeo.com/76979871" } });
    fireEvent.click(screen.getByRole("button", { name: /Create & add/ }));
    expect(screen.getByText(/Vimeo is no longer a lecture video source/)).toBeInTheDocument();
    expect(h.create).not.toHaveBeenCalled();
  });

  it("sends a YouTube link as an external source", () => {
    h.create.mockReturnValue({ unwrap: async () => ({}) });
    openNewLecture();
    fireEvent.click(screen.getByRole("tab", { name: "Video link" }));
    fireEvent.change(screen.getByPlaceholderText(/youtube\.com/), { target: { value: "https://youtu.be/dQw4w9WgXcQ" } });
    fireEvent.click(screen.getByRole("button", { name: /Create & add/ }));
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({
      kind: "lecture", body: expect.objectContaining({ video_source: "EXTERNAL", video_url: "https://youtu.be/dQw4w9WgXcQ" }),
    }));
  });
});
