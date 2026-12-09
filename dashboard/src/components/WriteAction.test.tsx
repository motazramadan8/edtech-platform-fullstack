/**
 * Service paused: write actions are drawn disabled with the reason (components/WriteAction.tsx), and every screen that
 * writes keeps its guards (a frozen table, like the colour allowlist: a count may grow, never shrink, and a new
 * writing file must be listed).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadOnlyContext } from "@/lib/suspension";
import { WriteAction } from "./WriteAction";

afterEach(cleanup);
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
  "pages/settings/useLookupTable.ts": "a hook: its buttons are in SettingsPage and SettingsV2",
  "pages/staff/useStaffPage.tsx": "a hook: its buttons are in StaffPage, StaffV2 and StaffDialogs",
  "pages/studio/useStudioSession.ts": "a hook: its buttons are in LectureStudioPage and LectureStudioV2",
};

/**
 * Guarded write actions per file (`<WriteAction`). A file may add guards (raise its number here), never lose one: a
 * new write button must be wrapped. A file that starts to call a mutation hook must appear here or in EXEMPT.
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
  "pages/courses/v2/StudentsTab.tsx": 2,
  "pages/exams/ExamsPage.tsx": 15,
  "pages/exams/StudentExamReviewPage.tsx": 4,
  "pages/exams/v2/ExamsManageV2.tsx": 15,
  "pages/exams/v2/StudentExamReviewV2.tsx": 4,
  "pages/library/LibraryPage.tsx": 6,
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
  "pages/settings/SettingsPage.tsx": 6,
  "pages/settings/v2/SettingsV2.tsx": 6,
  "pages/staff/StaffPage.tsx": 13,
  "pages/staff/v2/StaffDialogs.tsx": 2,
  "pages/staff/v2/StaffV2.tsx": 11,
  "pages/students/StudentActions.tsx": 12,
  "pages/students/StudentProfilePage.tsx": 8,
  "pages/students/StudentsPage.tsx": 9,
  "pages/students/v2/ProfileActions.tsx": 11,
  "pages/students/v2/ResetPasswordDialog.tsx": 2,
  "pages/students/v2/StudentDialogs.tsx": 2,
  "pages/students/v2/StudentInspector.tsx": 5,
  "pages/students/v2/StudentProfileV2.tsx": 8,
  "pages/students/v2/StudentsV2.tsx": 2,
  "pages/studio/ChapterEditor.tsx": 3,
  "pages/studio/LectureStudioPage.tsx": 4,
  "pages/studio/QuestionEditor.tsx": 2,
  "pages/studio/Timeline.tsx": 1,
  "pages/studio/UploadPanel.tsx": 1,
  "pages/studio/v2/LectureStudioV2.tsx": 2,
  "pages/studio/v2/QuestionInspector.tsx": 3,
  "pages/studio/v2/StudioOutline.tsx": 2,
};

const guards = (src: string) => (src.match(/<WriteAction[\s>]/g) ?? []).length;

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

  it("no file has fewer guards than recorded", () => {
    const lost = Object.entries(GUARDS)
      .map(([f, n]) => [f, n, SOURCES[f] === undefined ? -1 : guards(SOURCES[f])] as const)
      .filter(([, n, actual]) => actual < n);
    expect(lost, "a write button lost its <WriteAction> (or the file moved)").toEqual([]);
  });
});
