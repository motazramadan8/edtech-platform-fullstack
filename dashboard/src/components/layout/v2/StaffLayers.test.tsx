/**
 * Demo feedback A: in the v2 staff shell every dialog, drawer and confirmation follows the staff member's theme and
 * one layer order.
 * - Dialogs are drawn in the shell's overlay layer: inside the `.staff-v2` scope (the light or dark tokens) and the
 *   legacy bridge (a current dialog reused by a v2 screen reads those tokens instead of its navy), never inside the
 *   page, where a sticky header or table row painted over them.
 * - One layer order (lib/layers.ts): table head < header < drawer < modal < confirm < popover < toast.
 * - staff_ui_v2 off, and a screen kept in LegacySurface: dialogs stay where they are, exactly as before.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { useState } from "react";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import { LAYER_ORDER, Z, zIndexOf } from "@/lib/layers";
import { useConfirm } from "@/lib/confirm";
import { ConfirmProvider } from "@/components/lib/ConfirmDialog";
import { Modal } from "@/components/lib/ui";
import { Dialog } from "@/components/kit/list";
import { StaffTopBar, Table } from "@/components/kit/ui";
import { LegacySurface } from "@/components/LegacySurface";
import { OverlayClassProvider } from "@/lib/overlayLayer";
import { StaffSurface } from "@/components/StaffSurface";
import { AppLayout } from "../AppLayout";
import inspectorSrc from "@/pages/students/v2/StudentInspector.tsx?raw";
import searchSrc from "@/pages/overview/v2/HeaderSearch.tsx?raw";
import studioSrc from "@/pages/studio/v2/LectureStudioV2.tsx?raw";
import builderSrc from "@/pages/courses/CourseBuilderPage.tsx?raw";
import bankSrc from "@/pages/questions/QuestionBankPage.tsx?raw";
import assessmentSrc from "@/pages/assessments/AssessmentEditorPage.tsx?raw";

// the paused banner (SuspendedBanner) reads features-state: not paused here
vi.mock("@/services/featuresStateApi", () => ({ FEATURES_STATE_POLL_MS: 60_000, useFeaturesStateQuery: () => ({ data: undefined, refetch: () => {} }) }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }));
vi.mock("@/services/featuresApi", () => ({
  useFeaturesQuery: () => ({ data: ["exams", "online_sales", "student_tracking"], isLoading: false }),
}));
vi.mock("@/lib/permissions", () => ({
  usePermissions: () => ({ canArea: () => true, me: { full_name: "Staff", roles: ["Teacher"], is_superuser: false } }),
}));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({ data: { id: 1, roles: ["Teacher"], permissions: [], is_superuser: false }, error: undefined, refetch: () => {} }),
}));
vi.mock("@/services/reportsApi", async (orig) => ({ ...(await orig()), useGetOverviewQuery: () => ({ data: undefined }) }));

const store = () => configureStore({ reducer: { auth: () => ({ user: { phone_number: "01000000000" }, refreshToken: "r", token: "t" }) } });

function shell(version: UiVersion, theme: "light" | "dark", page: React.ReactNode) {
  return render(
    <Provider store={store()}>
      <StaffUiContext.Provider value={{ version, theme, toggleTheme: () => {} }}>
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/"]}>
            <Routes><Route element={<AppLayout />}><Route index element={page} /></Route></Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </StaffUiContext.Provider>
    </Provider>,
  );
}

/** A v2 page whose dialog opens inside a sticky panel under a sticky top bar (the /orders case). */
function V2Page({ kind }: { kind: "modal" | "dialog" | "confirm" }) {
  const [open, setOpen] = useState(false);
  const confirm = useConfirm();
  return (
    <StaffSurface>
      <StaffTopBar title="Fixture page" />
      <aside className="sticky top-20">
        <button type="button" onClick={() => (kind === "confirm" ? void confirm({ title: "Fixture confirm" }) : setOpen(true))}>open</button>
        {open && kind === "modal" && <Modal title="Fixture modal" onClose={() => setOpen(false)}><p>body</p></Modal>}
        {open && kind === "dialog" && <Dialog title="Fixture dialog" onClose={() => setOpen(false)}><p>body</p></Dialog>}
      </aside>
    </StaffSurface>
  );
}

const shellRoot = () => document.querySelector("[data-staff-shell]") as HTMLElement;

afterEach(() => cleanup());

describe("v2: dialogs are drawn in the theme scope, above the page", () => {
  it.each(["light", "dark"] as const)("%s: the current Modal reused by a v2 screen (proof viewer, Add to, Edit lecture)", (theme) => {
    shell("v2", theme, <V2Page kind="modal" />);
    fireEvent.click(screen.getByText("open"));
    const backdrop = screen.getByRole("dialog");
    const layer = backdrop.parentElement as HTMLElement;
    expect(layer).toHaveAttribute("data-overlay-layer");
    expect(layer).toHaveClass("staff-legacy-bridge");
    // inside the shell's .staff-v2 scope in the staff member's theme, outside the page (and its sticky boxes)
    expect(backdrop.closest(".staff-v2")).toBe(shellRoot());
    expect(shellRoot()).toHaveAttribute("data-staff-theme", theme);
    expect(backdrop.closest("main")).toBeNull();
    expect(backdrop).toHaveClass(Z.modal);
    expect(backdrop.style.zIndex).toBe("");
  });

  it.each(["light", "dark"] as const)("%s: the kit dialog", (theme) => {
    shell("v2", theme, <V2Page kind="dialog" />);
    fireEvent.click(screen.getByText("open"));
    const box = screen.getByRole("dialog", { name: "Fixture dialog" });
    const backdrop = box.parentElement as HTMLElement;
    expect(backdrop.closest("[data-overlay-layer]")).not.toBeNull();
    expect(backdrop.closest(".staff-v2")).toBe(shellRoot());
    expect(backdrop.closest("main")).toBeNull();
    expect(backdrop).toHaveClass(Z.modal);
    expect(box).toHaveClass("bg-ui-card", "text-ui-ink");
  });

  it("the confirmation prompt (its provider sits above the router) is drawn in the caller's layer, on the confirm layer", async () => {
    shell("v2", "light", <V2Page kind="confirm" />);
    await act(async () => { fireEvent.click(screen.getByText("open")); });
    const prompt = screen.getByRole("alertdialog");
    expect(prompt.closest("[data-overlay-layer]")).not.toBeNull();
    expect(prompt.closest(".staff-v2")).toBe(shellRoot());
    expect(prompt).toHaveClass(Z.confirm);
    expect(prompt.style.zIndex).toBe("");
  });
});

describe("review follow-ups", () => {
  it("a screen's overlay class goes with its dialogs into the layer (the studio's QuestionEditor keeps studio-v2.css)", () => {
    function Studio() {
      const [open, setOpen] = useState(false);
      return (
        <StaffSurface className="studio-v2-legacy">
          <OverlayClassProvider value="studio-v2-legacy">
            <button type="button" onClick={() => setOpen(true)}>open</button>
            {open && <Modal title="Fixture question" onClose={() => setOpen(false)}>body</Modal>}
          </OverlayClassProvider>
        </StaffSurface>
      );
    }
    shell("v2", "light", <Studio />);
    fireEvent.click(screen.getByText("open"));
    const backdrop = screen.getByRole("dialog");
    const scope = backdrop.closest(".studio-v2-legacy") as HTMLElement;
    expect(scope).toHaveAttribute("data-overlay-scope");
    expect(scope).toHaveClass("contents");
    expect(scope.closest("[data-overlay-layer]")).not.toBeNull();
    expect(backdrop.closest("main")).toBeNull();
    // the v2 studio gives its editors that class
    expect(studioSrc).toMatch(/<OverlayClassProvider value="studio-v2-legacy">/);
  });

  it("the light-on-dark inks of v1 dialogs reused by v2 read the bridge first (v1 keeps the same literal)", () => {
    for (const [src, ink] of [
      [bankSrc, 'var(--legacy-warn-ink, #FCD34D)'], [assessmentSrc, 'var(--legacy-warn-ink, #FCD34D)'],
      [builderSrc, 'var(--legacy-good-ink, #34D399)'], [builderSrc, 'var(--legacy-bad-ink, #FCA5A5)'], [builderSrc, 'var(--legacy-warn-ink, #FCD34D)'],
    ]) expect(src).toContain(ink);
    expect(bankSrc).not.toMatch(/color: "#FCD34D"/);
    expect(assessmentSrc).not.toMatch(/color: "#FCD34D"/);
  });

  it("a confirmation still open when the v2 shell goes away is answered 'no'", async () => {
    let answer: boolean | undefined;
    function Asker() {
      const confirm = useConfirm();
      return <StaffSurface><button type="button" onClick={() => { void confirm({ title: "Fixture confirm" }).then((ok) => { answer = ok; }); }}>ask</button></StaffSurface>;
    }
    const tree = (version: UiVersion) => (
      <Provider store={store()}>
        <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
          <ConfirmProvider>
            <MemoryRouter initialEntries={["/"]}>
              <Routes><Route element={<AppLayout />}><Route index element={<Asker />} /></Route></Routes>
            </MemoryRouter>
          </ConfirmProvider>
        </StaffUiContext.Provider>
      </Provider>
    );
    const { rerender } = render(tree("v2"));
    await act(async () => { fireEvent.click(screen.getByText("ask")); });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await act(async () => { rerender(tree("v1")); });
    expect(answer).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("staff_ui_v2 off and legacy screens: unchanged", () => {
  it("v1: the Modal and the prompt render in place, at their old z-index, with no redesign scope or bridge", async () => {
    shell("v1", "light", <V2Page kind="modal" />);
    fireEvent.click(screen.getByText("open"));
    const backdrop = screen.getByRole("dialog");
    expect(backdrop.closest("main")).not.toBeNull();
    expect(backdrop.style.zIndex).toBe("50");
    expect(backdrop.getAttribute("class")).toBeNull();
    expect(document.querySelector(".staff-legacy-bridge, [data-overlay-layer]")).toBeNull();
    cleanup();
    shell("v1", "light", <V2Page kind="confirm" />);
    await act(async () => { fireEvent.click(screen.getByText("open")); });
    const prompt = screen.getByRole("alertdialog");
    expect(prompt.style.zIndex).toBe("100");
    expect(prompt.getAttribute("class")).toBeNull();
    expect(prompt.closest(".staff-v2")).toBeNull();
  });

  it("a screen kept in LegacySurface keeps its dialogs in place, dark (no bridge)", () => {
    function Legacy() {
      const [open, setOpen] = useState(false);
      return (
        <LegacySurface>
          <button type="button" onClick={() => setOpen(true)}>open</button>
          {open && <Modal title="Legacy modal" onClose={() => setOpen(false)}>body</Modal>}
        </LegacySurface>
      );
    }
    shell("v2", "light", <Legacy />);
    fireEvent.click(screen.getByText("open"));
    const backdrop = screen.getByRole("dialog");
    expect(backdrop.closest("[data-legacy-surface]")).not.toBeNull();
    expect(backdrop.closest(".staff-legacy-bridge")).toBeNull();
    expect(backdrop.style.zIndex).toBe("50");
  });
});

// Vitest serves .css imports (?raw included) as empty modules: the stylesheet is read from disk, as the tokens
// test does (test/invariants.test.ts).
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync: (p: string, enc: string) => string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
const bridgeCss = fs.readFileSync(`${cwd}/src/styles/legacy-bridge.css`, "utf8");

describe("the bridge stylesheet: the v1 palette reads the redesign tokens", () => {
  const rule = bridgeCss.slice(bridgeCss.indexOf(".staff-legacy-bridge {"), bridgeCss.indexOf("}", bridgeCss.indexOf(".staff-legacy-bridge {")));
  it.each([
    ["--navy-700", "--ui-surface-card"], ["--navy-800", "--ui-surface-card"], ["--navy-950", "--ui-surface-page"],
    ["--border-medium", "--ui-line-strong"], ["--text-100", "--ui-ink"], ["--text-300", "--ui-ink-soft"], ["--text-500", "--ui-ink-muted"],
    ["--blue-600", "--ui-brand-primary"], ["--gold-500", "--ui-brand-accent"], ["--legacy-bad-ink", "--ui-bad"], ["--legacy-warn-ink", "--ui-warn"], ["--legacy-good-ink", "--ui-good"],
  ])("%s → %s", (v1, token) => {
    expect(rule).toMatch(new RegExp(`${v1}:\\s*var\\(${token}\\);`));
  });

  it("no colour of its own (tokens only)", () => {
    const code = bridgeCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/);
  });

  it("the v2 scrollbar thumb is the theme line (the dark bar at the inline-end edge); legacy screens keep theirs", () => {
    expect(bridgeCss).toMatch(/\.staff-v2 ::-webkit-scrollbar-thumb \{ background: var\(--ui-line-strong\); \}/);
    expect(bridgeCss).toMatch(/\[data-legacy-surface\] ::-webkit-scrollbar-thumb \{ background: var\(--border-medium\); \}/);
  });
});

describe("one layer order (lib/layers.ts)", () => {
  it("table head < header < drawer < modal < confirm < popover < toast", () => {
    const z = LAYER_ORDER.map(zIndexOf);
    expect(z.every((n) => Number.isFinite(n))).toBe(true);
    expect(z).toEqual([...z].sort((a, b) => a - b));
    expect(new Set(z).size).toBe(z.length);
    expect(zIndexOf("header")).toBeLessThan(zIndexOf("drawer"));
    expect(zIndexOf("tableHead")).toBeLessThan(zIndexOf("header"));
    expect(zIndexOf("drawer")).toBeLessThan(zIndexOf("modal"));
    expect(zIndexOf("modal")).toBeLessThan(zIndexOf("toast"));
  });

  it("the kit uses the scale: sticky table head, page header, dialog", () => {
    shell("v2", "light", (
      <StaffSurface>
        <StaffTopBar title="Fixture" />
        <Table stickyHeader caption="Fixture table" columns={[{ key: "a", header: "A", cell: (r: { a: string }) => r.a }]} rows={[{ a: "x" }]} rowKey={(r) => r.a} />
      </StaffSurface>
    ));
    expect(screen.getByRole("columnheader", { name: "A" })).toHaveClass(Z.tableHead);
    expect(screen.getByRole("banner")).toHaveClass(Z.header);
  });

  it("the student drawer and the header search popup use the scale (no z-index of their own)", () => {
    expect(inspectorSrc).toMatch(/Z\.drawer/);
    expect(searchSrc).toMatch(/Z\.popover/);
    for (const src of [inspectorSrc, searchSrc]) expect(src).not.toMatch(/\bz-(?:\d+|\[\d+\])/);
  });
});
