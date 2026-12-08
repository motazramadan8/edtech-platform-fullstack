import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { StaffMe } from "@/lib/access";
import { t } from "@/i18n";
import { AddDialog, TreeItemEditor } from "./CourseBuilderPage";
import { EditDialog } from "@/pages/library/LibraryPage";

/* Demo feedback B: the dialogs v2 reuses from the current builder and library, opened in Arabic, show no English
   apart from brand and format names. The dashboard picks its language before any module loads (i18n/index.ts
   reads it from storage), so the test does the same. The static check (src/test/staffV2Strings.test.ts) covers
   every v2 file; this one shows the result on the screens the owner reported. */
const h = vi.hoisted(() => {
  localStorage.setItem("dashboard_lang", "ar");
  return { data: {} as Record<string, unknown> };
});
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: ["lecture_studio"], isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({
    data: { id: 1, is_superuser: false, can_manage_staff: false, roles: ["Teacher"],
      permissions: ["courses.view_course", "courses.change_course", "courses.change_contentplacement", "courses.change_lecture", "courses.view_lecture"] } satisfies StaffMe,
    isLoading: false,
  }),
}));
vi.mock("@/services/libraryApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), h.data));
vi.mock("@/services/coursesApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {}));

afterEach(() => { cleanup(); for (const k of Object.keys(h.data)) delete h.data[k]; });

/** Brand and file-format names, right in Arabic text too. */
const ALLOWED = new Set(["YouTube", "https", "Word", "Excel", "PowerPoint"]);

/** Latin words (with a lower-case letter: MP4, JPG and the like are format codes) in the dialog's text and labels. */
function english(): string[] {
  const dialog = screen.getByRole("dialog");
  const texts = [dialog.textContent ?? ""];
  dialog.querySelectorAll("[title], [aria-label], [placeholder]").forEach((el) => {
    for (const a of ["title", "aria-label", "placeholder"]) {
      const v = el.getAttribute(a);
      if (v && !/^https?:/.test(v)) texts.push(v);
    }
  });
  return [...new Set(texts.join(" ").match(/[A-Za-z]*[a-z][A-Za-z]*/g) ?? [])].filter((w) => w.length > 1 && !ALLOWED.has(w));
}

function show(ui: ReactNode) {
  const store = configureStore({ reducer: { none: () => 0 } });
  return render(<Provider store={store}><MemoryRouter>{ui}</MemoryRouter></Provider>);
}

const lecture = {
  id: 7, title: "محاضرة تجريبية", description: "وصف", is_active: true, can_edit: true, usage_count: 2,
  video_source: "UPLOAD", video_url: "", video_file_url: "/media/v.mp4", thumbnail_url: "/media/t.png", metadata_status: "PENDING",
};

describe("reused staff dialogs in Arabic", () => {
  it("the language is Arabic", () => {
    expect(t("library.save")).toBe("حفظ");
  });

  it('"Add to": title, the four kinds, each form and the add-existing list', () => {
    h.data.useListLibraryQuery = { count: 1, results: [{ id: 3, title: "وحدة موجودة", usage_count: 2, is_active: true }] };
    show(<AddDialog container={{ course: 3, label: t("courseBuilder.courseRoot") }} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "إضافة إلى جذر الكورس" })).toBeInTheDocument();
    expect(english()).toEqual([]);

    const dialog = screen.getByRole("dialog");
    for (const kind of ["وحدة", "محاضرة", "مستند", "تقييم"]) {
      fireEvent.click(within(dialog).getByRole("button", { name: kind }));
      expect(english(), kind).toEqual([]);
      if (kind === "محاضرة") {
        for (const tab of within(dialog).getAllByRole("tab")) {
          fireEvent.click(tab);
          expect(english(), tab.textContent ?? "").toEqual([]);
        }
      }
    }
    expect(within(dialog).getByRole("button", { name: /إنشاء وإضافة/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: t("courseBuilder.addExistingReuse") }));
    expect(screen.getByText("وحدة موجودة")).toBeInTheDocument();
    expect(english()).toEqual([]);
  });

  it('"Edit lecture" from the builder: an uploaded lecture, its replace-video field and what is attached', () => {
    h.data.useGetLibraryItemQuery = lecture;
    show(<TreeItemEditor kind="lecture" id={7} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "تعديل المحاضرة" })).toBeInTheDocument();
    expect(screen.getByText("استبدال ملف الفيديو (اختياري)")).toBeInTheDocument();
    expect(screen.getByText(/فيديو مرفوع مسبقًا/)).toBeInTheDocument();
    expect(english()).toEqual([]);
  });

  it('the library\'s "New lecture" and the other kinds, new and edited', () => {
    const { unmount } = show(<EditDialog kind="lecture" item={null} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "محاضرة جديدة" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "حفظ" })).toBeInTheDocument();
    for (const source of ["NONE", "EXTERNAL", "UPLOAD"]) {
      fireEvent.change(screen.getByRole("combobox"), { target: { value: source } });
      expect(english(), source).toEqual([]);
    }
    unmount();
    for (const kind of ["module", "document", "assessment"] as const) {
      for (const item of [null, { ...lecture, title: "عنصر", usage_count: 1 }]) {
        const r = show(<EditDialog kind={kind} item={item as never} onClose={() => {}} />);
        expect(english(), `${kind} ${item ? "edit" : "new"}`).toEqual([]);
        r.unmount();
      }
    }
  });
});
