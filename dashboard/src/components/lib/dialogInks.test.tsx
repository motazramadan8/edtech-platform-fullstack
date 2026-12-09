/**
 * Demo feedback (Supervisor 13:05, 16.png): text in the course builder's dialogs was faint in the v2 staff shell. The
 * dialogs the v2 builder, library and inspector open ("Add to" with the "Add existing" list, "Edit lecture" / "New
 * lecture") are the current ones, drawn in the overlay layer on the legacy bridge (styles/legacy-bridge.css). Their text
 * must take its colour from a palette variable the bridge maps to a measured token (styles/tokens.contrast.test.ts),
 * never from an old grey utility class or a raw colour, and the item titles of the "existing" list must name their ink
 * rather than inherit one.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryItem } from "@/types/library";

const h = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@/services/libraryApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.data));
vi.mock("@/services/coursesApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));
vi.mock("@/pages/studio/access", () => ({ useCanOpenStudio: () => true }));

import { AddDialog, TreeItemEditor } from "@/pages/courses/CourseBuilderPage";
import { EditDialog } from "@/pages/library/LibraryPage";

// Read from disk: Vitest serves .css imports as empty modules.
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync: (p: string, enc: string) => string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const BRIDGE_CSS = fs.readFileSync(`${cwd}/src/styles/legacy-bridge.css`, "utf8");
const BRIDGED = new Set([...BRIDGE_CSS.slice(0, BRIDGE_CSS.indexOf("\n}")).matchAll(/(--[\w-]+):/g)].map(([, k]) => k));

const lecture = (id: number, extra: Partial<LibraryItem> = {}) => ({
  id, title: `Fixture lecture ${id}`, description: "Fixture description.", is_active: true, usage_count: 2, can_edit: true,
  created_by_phone: null, updated_at: "2026-01-15T09:00:00Z", video_source: "UPLOAD", video_provider: "LOCAL", video_url: "",
  video_file_url: "/fixture-media/silence.wav", duration: 18, duration_seconds: 1080, metadata_status: "PENDING", ...extra,
}) as LibraryItem;

const OLD_GREY = /\b(?:text|placeholder:text)-(?:gray|slate|zinc|neutral|stone|white|black)(?:-\d{2,3})?\b|\btext-muted-foreground\b|\btext-\[#|(?<![:\w-])opacity-\d/;

/** Every element of the open dialog: no old grey class, no inline fade outside a disabled or busy control, every text
 *  colour a bridged palette variable. */
function expectTokenInks(dialog: HTMLElement) {
  const els = [dialog, ...dialog.querySelectorAll<HTMLElement>("*")];
  const classes = els.map((el) => el.getAttribute("class") ?? "").filter((c) => OLD_GREY.test(c));
  expect(classes).toEqual([]);
  // an inline opacity fades the text drawn in it: allowed only on a disabled or busy control (WCAG 1.4.3 exempts those)
  const faded = els.filter((el) => {
    const m = /(?:^|;)\s*opacity:\s*([\d.]+)/.exec(el.getAttribute("style") ?? "");
    return m && Number(m[1]) < 1 && !el.closest(':disabled, [aria-disabled="true"], [aria-busy="true"]');
  }).map((el) => el.outerHTML.slice(0, 120));
  expect(faded).toEqual([]);
  const inks = els.flatMap((el) => [...(el.getAttribute("style") ?? "").matchAll(/(?:^|;)\s*color:\s*([^;]+)/g)].map(([, v]) => v.trim()));
  expect(inks.length).toBeGreaterThan(3);
  for (const ink of inks) {
    const m = /^var\((--[\w-]+)(?:,[^)]*)?\)$/.exec(ink);
    expect(m, `${ink}: a raw colour in the dialog`).not.toBeNull();
    expect(BRIDGED.has(m![1]), `${m![1]} has no token in the legacy bridge`).toBe(true);
  }
}

function show(ui: React.ReactNode) {
  const store = configureStore({ reducer: { none: () => 0 } });
  render(<Provider store={store}><MemoryRouter>{ui}</MemoryRouter></Provider>);
  return screen.getByRole("dialog");
}

// stubHooks keeps the object it is given: change its keys, never replace it
afterEach(() => { cleanup(); for (const k of Object.keys(h.data)) delete h.data[k]; });

describe("the course builder's dialogs read token inks only", () => {
  it("Add to → Add existing: the list's titles name their ink (--text-100), the meta and the search use bridged inks", () => {
    h.data.useListLibraryQuery = {
      count: 2, next: null, previous: null, results: [lecture(11, { title: "Fixture unit 1" }), lecture(12, { title: "Fixture unit 2" })],
    };
    const dialog = show(<AddDialog container={{ parent_module: 4, label: "Fixture unit" }} onClose={() => {}} />);
    fireEvent.click(dialog.querySelector("[data-add-existing]")!);
    const rows = dialog.querySelectorAll<HTMLElement>("[data-library-pick]");
    expect(rows).toHaveLength(2);
    expect(screen.getByText("Fixture unit 1")).toHaveStyle({ color: "var(--text-100)" });
    expectTokenInks(dialog);
  });

  it("Add to → Create new, a lecture: the field captions, the Dropzone label and its hint", () => {
    const dialog = show(<AddDialog container={{ course: 3, label: "Course" }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Lecture" }));
    expectTokenInks(dialog);
  });

  it("Edit lecture (from the builder's inspector): the shared warning, the studio hint, captions and upload hints", () => {
    h.data.useGetLibraryItemQuery = lecture(3);
    const dialog = show(<TreeItemEditor kind="lecture" id={3} onClose={() => {}} />);
    expect(dialog).toHaveTextContent("Edit lecture");
    expectTokenInks(dialog);
  });

  it("New lecture (the library's New)", () => {
    const dialog = show(<EditDialog kind="lecture" item={null} onClose={() => {}} />);
    expectTokenInks(dialog);
  });
});
