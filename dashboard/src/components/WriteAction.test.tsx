/**
 * Service paused: write actions are drawn disabled with the reason (components/WriteAction.tsx), and every screen that
 * writes keeps its guards (a frozen table, like the colour allowlist: exact counts, so a lost guard and a new
 * unrecorded one both fail, and a new writing file must be listed). Writes that do not start from a button (drag and
 * drop, save on blur, save on Enter, a switch) are found by pattern and need useReadOnly() in the same file.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadOnlyContext } from "@/lib/suspension";
import { WriteAction } from "./WriteAction";
import { Btn } from "./kit/ui";
import { Button } from "./ui/button";

afterEach(cleanup);

// Vitest serves .css imports (?raw included) as empty modules: read from disk, as styles/tokens.contrast.test.ts does.
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as {
  readFileSync: (p: string, enc: string) => string;
  readdirSync: (p: string, o: { recursive: true }) => string[];
};
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
const uncomment = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** Every stylesheet under src/ (index.css, styles/, screen-local ones such as pages/studio/v2/studio-v2.css). */
const CSS_FILES = Object.fromEntries(fs.readdirSync(`${cwd}/src`, { recursive: true })
  .filter((f) => f.endsWith(".css"))
  .map((f) => [f, uncomment(fs.readFileSync(`${cwd}/src/${f}`, "utf8"))]));
const REASON = "The platform is paused";

function draw(paused: boolean, onClick = vi.fn(), onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())) {
  render(
    <ReadOnlyContext.Provider value={paused}>
      <MemoryRouter>
        <WriteAction><button type="button" className="btn-primary" onClick={onClick}>Save</button></WriteAction>
        <WriteAction><a href="/courses/new" className="x">New course</a></WriteAction>
        <form onSubmit={onSubmit}>
          <input aria-label="name" />
          <WriteAction><button type="submit" disabled>Create</button></WriteAction>
        </form>
        <WriteAction when={false}><button type="button">Follow up</button></WriteAction>
      </MemoryRouter>
    </ReadOnlyContext.Provider>,
  );
  return { onClick, onSubmit };
}

describe("WriteAction", () => {
  it("not paused: the action is unchanged (marked data-write), and works", () => {
    const { onClick } = draw(false);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("data-write");
    expect(save).not.toHaveAttribute("aria-disabled");
    expect(save).not.toHaveAttribute("title");
    fireEvent.click(save);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("paused: aria-disabled, focusable, the reason as tooltip and text; clicks and submits do nothing", () => {
    const { onClick, onSubmit } = draw(true);
    const save = screen.getByRole("button", { name: /Save/ });
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).not.toBeDisabled(); // focusable, so the tooltip reaches keyboard users
    expect(save).toHaveAttribute("title", REASON);
    expect(save).toHaveTextContent(REASON);
    expect(save.className).toContain("btn-primary");
    save.focus();
    expect(save).toHaveFocus();
    fireEvent.click(save);
    expect(onClick).not.toHaveBeenCalled();

    const link = screen.getByRole("link", { name: /New course/ });
    expect(link).toHaveAttribute("aria-disabled", "true");
    expect(fireEvent.click(link)).toBe(false); // navigation prevented

    const create = screen.getByRole("button", { name: /Create/ });
    expect(create).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(create);
    expect(onSubmit).not.toHaveBeenCalled();

    const follow = screen.getByRole("button", { name: "Follow up" });
    expect(follow).not.toHaveAttribute("aria-disabled");
    expect(follow).not.toHaveAttribute("data-write");
  });

  // PR 177 follow-up: small bordered icon buttons at opacity 0.5 still read as active on dark.
  it("paused only: drawn clearly disabled (data-paused, opacity 0.4, grayscale), on buttons, links and kit buttons", () => {
    const kit = (paused: boolean) => render(
      <ReadOnlyContext.Provider value={paused}>
        <WriteAction><Btn tone="primary">Kit save</Btn></WriteAction>
        <WriteAction><Button variant="outline">Ui save</Button></WriteAction>
        <WriteAction><button type="button" className="opacity-100 hover:bg-ui-tint-primary">Icon</button></WriteAction>
      </ReadOnlyContext.Provider>,
    );
    const names = [/Save/, /Create/, /Kit save/, /Ui save/, /Icon/];
    const all = () => [...names.map((n) => screen.getByRole("button", { name: n })), screen.getByRole("link", { name: /New course/ })];

    draw(false); kit(false);
    for (const el of all()) {
      expect(el, el.textContent!).not.toHaveAttribute("data-paused");
      expect(el.className).not.toMatch(/\b(grayscale|opacity-40)\b/);
      expect(el.style.opacity).toBe("");
      expect(el.style.filter).toBe("");
    }
    expect(screen.getByRole("button", { name: /Icon/ }).className).toContain("opacity-100");
    cleanup();

    draw(true); kit(true);
    for (const el of all()) {
      expect(el, el.textContent!).toHaveAttribute("data-paused");
      expect(el.className).toMatch(/\bgrayscale\b/);
      expect(el.className).toMatch(/\bopacity-40\b/);
      expect(el.style.opacity).toBe("0.4");
      expect(el.style.filter).toBe("grayscale(1)");
    }
    const icon = screen.getByRole("button", { name: /Icon/ });
    expect(icon.className).not.toContain("opacity-100"); // its own opacity cannot undo the paused look
    expect(icon.className).toContain("hover:bg-ui-tint-primary"); // kept: switched off by CSS on [data-paused]
    expect(screen.getByRole("button", { name: "Follow up" })).not.toHaveAttribute("data-paused"); // when={false}
  });

  it("the CSS switches every hover: utility and every legacy button hover off on [data-paused]", () => {
    expect(CSS_FILES["index.css"]).toMatch(/@custom-variant hover\s*\{\s*@media \(hover: hover\)\s*\{\s*&:hover:where\(:not\(\[data-paused\]\)\)\s*\{\s*@slot;/);
    expect(Object.keys(CSS_FILES)).toEqual(expect.arrayContaining(["styles/legacy-bridge.css", "pages/studio/v2/studio-v2.css"]));
    const ungated = Object.entries(CSS_FILES).flatMap(([f, css]) =>
      [...css.matchAll(/([^\n{},]*(?:\.btn-[\w-]+|\.ce-icon-btn|\.inbox-cta|a\.person-chip)):hover(?!:where\(:not\(\[data-paused\]\)\))/g)]
        .map((m) => `${f}: ${m[1].trim()}`));
    expect(ungated, "gate a button hover with :hover:where(:not([data-paused]))").toEqual([]);
  });

  it("paused: a child disabled for another reason stays disabled; its own title is kept, the reason added", () => {
    draw(true);
    expect(screen.getByRole("button", { name: /Create/ })).toBeDisabled();
    cleanup();
    render(
      <ReadOnlyContext.Provider value={true}>
        <WriteAction><button type="button" title="Remove from this assessment">x</button></WriteAction>
      </ReadOnlyContext.Provider>,
    );
    expect(screen.getByRole("button", { name: /x/ })).toHaveAttribute("title", `Remove from this assessment (${REASON})`);
  });

  // Enter in a text field submits the form through its default button (implicit submission: the browser clicks it);
  // jsdom does not do that on its own, so the test does what the browser does after the key press.
  function enterInForm(paused: boolean) {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <ReadOnlyContext.Provider value={paused}>
        <form onSubmit={onSubmit}>
          <input aria-label="title" defaultValue="Unit 1" />
          <WriteAction><button type="submit">Add</button></WriteAction>
        </form>
      </ReadOnlyContext.Provider>,
    );
    const input = screen.getByRole("textbox", { name: "title" });
    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });
    (input as HTMLInputElement).form!.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
    cleanup();
    return onSubmit;
  }

  it("paused: Enter inside a form input does not submit the write", () => {
    expect(enterInForm(false)).toHaveBeenCalledTimes(1); // the simulation submits when not paused
    expect(enterInForm(true)).not.toHaveBeenCalled();
  });
});

/* ── every writing screen keeps its guards ─────────────────────────────────────────────────────────────────────── */
const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../test/**"], {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>).map(([k, v]) => [k.replace(/^\.\.\//, ""), v]),
);

/** Files that call a mutation hook and have no button of their own; each says why. */
const EXEMPT: Record<string, string> = {
  "pages/auth/LoginPage.tsx": "sign in stays open while paused (backend ALWAYS)",
  "pages/courses/v2/useCourseDraft.ts": "a hook: its save buttons are in CourseBuilderV2 and CourseSettings",
  "pages/library/useLibraryActions.tsx": "a hook: its buttons are in LibraryPage and LibraryV2",
  "pages/orders/useOrderDecision.ts": "a hook: its buttons are in OrdersPage and OrdersV2",
  "pages/settings/useLookupTable.ts": "a hook: its buttons are in SettingsPage and SettingsV2",
  "pages/staff/useStaffPage.tsx": "a hook: its buttons are in StaffPage, StaffV2 and StaffDialogs",
  "pages/studio/useStudioSession.ts": "a hook: its buttons are in LectureStudioPage and LectureStudioV2",
};

/**
 * Guarded write actions per file (`<WriteAction`), exact: a new write button is wrapped and its number raised here; a
 * guard that goes away fails until the number is lowered on purpose. A file that starts to call a mutation hook must
 * appear here or in EXEMPT.
 */
const GUARDS: Record<string, number> = {
  "pages/assessments/AssessmentEditorPage.tsx": 6,
  "pages/assessments/v2/AssessmentEditorV2.tsx": 6,
  "pages/courses/CourseBuilderPage.tsx": 20,
  "pages/courses/CourseEditorPage.tsx": 32,
  "pages/courses/CoursesPage.tsx": 8,
  "pages/courses/v2/CourseBuilderV2.tsx": 4,
  "pages/courses/v2/CourseSettings.tsx": 6,
  "pages/courses/v2/CoursesListV2.tsx": 8,
  "pages/courses/v2/Curriculum.tsx": 3,
  "pages/courses/v2/Inspector.tsx": 7,
  "pages/courses/v2/LocksTab.tsx": 5,
  "pages/courses/v2/StudentsTab.tsx": 2,
  "pages/exams/ExamsPage.tsx": 15,
  "pages/exams/StudentExamReviewPage.tsx": 4,
  "pages/exams/v2/ExamsManageV2.tsx": 15,
  "pages/exams/v2/StudentExamReviewV2.tsx": 4,
  "pages/library/LibraryPage.tsx": 6,
  "pages/library/ResultsDetailField.tsx": 1,
  "pages/library/v2/LibraryV2.tsx": 5,
  "pages/library/v2/UsedIn.tsx": 1,
  "pages/orders/OrdersPage.tsx": 2,
  "pages/orders/ProofPanel.tsx": 2,
  "pages/orders/v2/OrdersV2.tsx": 4,
  "pages/overview/OverviewPage.tsx": 1,
  "pages/overview/v2/StaffHomeV2.tsx": 3,
  "pages/questions/QuestionBankPage.tsx": 6,
  "pages/questions/v2/QuestionBankV2.tsx": 3,
  "pages/questions/v2/QuestionForm.tsx": 3,
  "pages/questions/v2/QuestionImageField.tsx": 2,
  "pages/settings/SettingsPage.tsx": 6,
  "pages/settings/v2/DeviceLimitPanel.tsx": 1,
  "pages/settings/v2/SettingsV2.tsx": 6,
  "pages/staff/StaffPage.tsx": 13,
  "pages/staff/v2/StaffDialogs.tsx": 2,
  "pages/staff/v2/StaffV2.tsx": 11,
  "pages/speaking/AiMinutesPage.tsx": 6,
  "pages/speaking/RequestMinutesDialog.tsx": 1,
  "pages/speaking/SpeakingQuestionPage.tsx": 1,
  "pages/speaking/SpeakingReviewPage.tsx": 3,
  "pages/speaking/guide/GuideCard.tsx": 9,
  "pages/students/StudentActions.tsx": 12,
  "pages/students/StudentProfilePage.tsx": 8,
  "pages/students/StudentsPage.tsx": 9,
  "pages/students/v2/ProfileActions.tsx": 11,
  "pages/students/v2/ResetPasswordDialog.tsx": 2,
  "pages/students/v2/StudentDevices.tsx": 2,
  "pages/students/v2/StudentDialogs.tsx": 2,
  "pages/students/v2/StudentInspector.tsx": 5,
  "pages/students/v2/StudentProfileV2.tsx": 8,
  "pages/students/v2/StudentsV2.tsx": 2,
  "pages/studio/ChapterEditor.tsx": 3,
  "pages/studio/LectureStudioPage.tsx": 4,
  "pages/studio/QuestionEditor.tsx": 2,
  "pages/studio/Timeline.tsx": 1,
  "pages/studio/UploadPanel.tsx": 1,
  "pages/studio/VStreamPanel.tsx": 5,
  "pages/studio/v2/LectureStudioV2.tsx": 2,
  "pages/studio/v2/QuestionInspector.tsx": 3,
  "pages/studio/v2/StudioOutline.tsx": 2,
};

const guards = (src: string) => (src.match(/<WriteAction[\s>]/g) ?? []).length;

/**
 * Write triggers that are not buttons, so <WriteAction> cannot cover them. A file with one must read useReadOnly() (and
 * gate the trigger with it), or be listed in TRIGGER_EXEMPT with the reason.
 */
const TRIGGERS: Record<string, RegExp> = {
  "drag and drop": /\bonDrop\s*[=:]|\bdraggable\b/,
  "save on blur": /onBlur=\{[^\n]{0,200}?\b(update\w*|save\w*|run|wrap|mutate\w*|commit\w*)\(|onBlur=\{\s*(save|submit|commit|update)\w*\s*\}/,
  "save on Enter": /onKeyDown=\{[^\n]{0,200}?"Enter"[^\n]{0,120}?\b(save\w*|grant\w*|onGrant|create\w*|handle\w*|onEnter|add\w*|submit\w*|commit\w*|update\w*|run|wrap)\(|onKeyDown=\{\s*(on)?([Ss]ave|[Ss]ubmit|[Cc]ommit|[Gg]rant|[Cc]reate)\w*\s*\}/,
  "switch": /<Switch\b[^>]*?onCheckedChange/,
};
const TRIGGER_EXEMPT: Record<string, string> = {};

describe("every writing screen keeps its write guards", () => {
  it("each file that calls a mutation hook is guarded or exempt (with a reason)", () => {
    const writers = Object.keys(SOURCES).filter((f) => f.startsWith("pages/") && /\buse[A-Z]\w*Mutation\(/.test(SOURCES[f]));
    const unlisted = writers.filter((f) => !(f in GUARDS) && !(f in EXEMPT));
    expect(unlisted, "wrap its write buttons in <WriteAction> and list the file in GUARDS").toEqual([]);
    for (const [f, why] of Object.entries(EXEMPT)) {
      expect(SOURCES[f], f).toBeDefined();
      expect(why.trim()).not.toBe("");
    }
  });

  it("each file has exactly the recorded number of guards", () => {
    const changed = Object.entries(GUARDS)
      .map(([f, n]) => [f, n, SOURCES[f] === undefined ? -1 : guards(SOURCES[f])] as const)
      .filter(([, n, actual]) => actual !== n);
    expect(changed, "a write button lost (or gained) its <WriteAction>: wrap it, or update GUARDS on purpose").toEqual([]);
    const unrecorded = Object.keys(SOURCES).filter((f) => f.startsWith("pages/") && guards(SOURCES[f]) > 0 && !(f in GUARDS));
    expect(unrecorded, "list the file in GUARDS").toEqual([]);
  });

  it("each non-button write trigger (drop, blur, Enter, switch) is gated by useReadOnly() or exempt", () => {
    const found = Object.keys(SOURCES).filter((f) => f.startsWith("pages/"))
      .flatMap((f) => Object.entries(TRIGGERS).filter(([, re]) => re.test(SOURCES[f])).map(([kind]) => [f, kind] as const));
    expect(found.length).toBeGreaterThan(0); // the patterns still match something
    const ungated = found.filter(([f]) => !/\buseReadOnly\(\)/.test(SOURCES[f]) && !(f in TRIGGER_EXEMPT));
    expect(ungated, "gate the trigger with useReadOnly(), or exempt the file with a reason").toEqual([]);
    for (const why of Object.values(TRIGGER_EXEMPT)) expect(why.trim()).not.toBe("");
  });

  it("the trigger patterns catch what they are meant to", () => {
    const hit = (src: string) => Object.entries(TRIGGERS).filter(([, re]) => re.test(src)).map(([k]) => k);
    expect(hit(`<div draggable onDrop={(e) => reorder()} />`)).toEqual(["drag and drop"]);
    expect(hit(`<input onBlur={(e) => wrap(updateLink({ id }))} />`)).toEqual(["save on blur"]);
    expect(hit(`<input onKeyDown={(e) => e.key === "Enter" && onGrant()} />`)).toEqual(["save on Enter"]);
    expect(hit(`<Switch checked={x} onCheckedChange={(v) => updateCourse({ v })} />`)).toEqual(["switch"]);
    expect(hit(`<input onBlur={save} />`)).toEqual(["save on blur"]);
    expect(hit(`<input onKeyDown={onSubmitKey} />`)).toEqual(["save on Enter"]);
    expect(hit(`<input onKeyDown={(e) => { if (e.key === "Escape") close(); }} />`)).toEqual([]);
    expect(hit(`<input onKeyDown={onKeyDown} onBlur={close} />`)).toEqual([]);
  });
});
