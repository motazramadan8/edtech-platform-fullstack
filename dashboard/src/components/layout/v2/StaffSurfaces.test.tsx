/**
 * One theme under staff_ui_v2 (design audit finding #9, fix plan PR 1): the shell, the page, the space below a short
 * page and the loading line are all the redesign surface in the staff member's light or dark choice. Every routed
 * screen either has a redesigned version (it switches on staff_ui_v2) or is a documented not-yet-redesigned screen
 * kept whole in its dark page (LegacySurface). With staff_ui_v2 off nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { LAST_VERSION_KEY, StaffUiContext, lastVersion, rememberVersion, type UiVersion } from "@/lib/uiVersion";
import { LegacySurface } from "@/components/LegacySurface";
import { StaffSurface } from "@/components/StaffSurface";
import { AppLayout } from "../AppLayout";

const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob(["../../../**/*.{ts,tsx}", "!../../../**/*.test.{ts,tsx}"], {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>).map(([k, v]) => [k.replace(/^(\.\.\/)+/, ""), v]),
);
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const h = vi.hoisted(() => ({ me: { id: 1, roles: ["Teacher"], permissions: [], is_superuser: false } as unknown }));
// the paused banner (SuspendedBanner) reads features-state: not paused here
vi.mock("@/services/featuresStateApi", () => ({ FEATURES_STATE_POLL_MS: 60_000, useFeaturesStateQuery: () => ({ data: undefined, refetch: () => {} }) }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }));
// the sidebar reads the installed modules (flags PR 5): every gated module ON, as on an --all install
vi.mock("@/services/featuresApi", () => ({
  useFeaturesQuery: () => ({ data: ["exams", "online_sales", "student_tracking"], isLoading: false }),
}));
vi.mock("@/lib/permissions", () => ({
  usePermissions: () => ({ canArea: () => true, me: { full_name: "Staff", roles: ["Teacher"], is_superuser: false } }),
}));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({ data: h.me, error: undefined, refetch: () => {} }),
}));
vi.mock("@/services/reportsApi", async (orig) => ({ ...(await orig()), useGetOverviewQuery: () => ({ data: undefined }) }));

const store = () => configureStore({ reducer: { auth: () => ({ user: { phone_number: "01000000000" }, refreshToken: "r", token: "t" }) } });
function shell(version: UiVersion, theme: "light" | "dark", page: React.ReactNode = <p>page body</p>) {
  return render(
    <Provider store={store()}>
      <StaffUiContext.Provider value={{ version, theme, toggleTheme: () => {} }}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes><Route element={<AppLayout />}><Route index element={page} /></Route></Routes>
        </MemoryRouter>
      </StaffUiContext.Provider>
    </Provider>,
  );
}

beforeEach(() => { localStorage.clear(); h.me = { id: 1, roles: ["Teacher"], permissions: [], is_superuser: false }; });
afterEach(() => cleanup());

describe("the v2 shell is one theme", () => {
  it.each(["light", "dark"] as const)("%s: the shell, nav and page area share one .staff-v2 scope and the page colour", (theme) => {
    const { container } = shell("v2", theme);
    const root = container.querySelector("[data-staff-shell]") as HTMLElement;
    expect(root).toHaveClass("staff-v2", "bg-ui-page");
    expect(root).toHaveAttribute("data-staff-theme", theme);
    expect(root.getAttribute("style") ?? "").not.toMatch(/navy/);
    const main = screen.getByText("page body").closest("main") as HTMLElement;
    expect(main.closest(".staff-v2")).toBe(root);
    expect(screen.getByTestId("staff-side-nav").closest(".staff-v2")).toBe(root);
  });

  it("v1: the current shell, no redesign scope anywhere", () => {
    const { container } = shell("v1", "light");
    expect(container.querySelector(".staff-v2")).toBeNull();
    expect(container.querySelector("[data-legacy-surface]")).toBeNull();
  });
});

describe("the loading line", () => {
  it("first visit / current shell: exactly the current dark loading line", () => {
    const { container } = shell("loading", "light");
    const el = container.firstElementChild as HTMLElement;
    expect(el).not.toHaveClass("staff-v2");
    expect(el.getAttribute("style")).toContain("background: rgb(6, 12, 24)");
  });

  it("last time on the redesign: the redesign page colour in the staff member's theme", () => {
    rememberVersion("v2");
    const { container } = shell("loading", "light");
    const el = container.querySelector("[data-loading-surface]") as HTMLElement;
    expect(el).toHaveClass("staff-v2", "bg-ui-page");
    expect(el).toHaveAttribute("data-staff-theme", "light");
  });

  it("v2 settled while the account loads: the redesign colour (dark when chosen)", () => {
    h.me = undefined;
    const { container } = shell("v2", "dark");
    expect(container.querySelector("[data-loading-surface]")).toHaveAttribute("data-staff-theme", "dark");
  });

  it("the remembered value: 'loading' is never stored; anything but 'v2' reads as v1", () => {
    rememberVersion("loading");
    expect(localStorage.getItem(LAST_VERSION_KEY)).toBeNull();
    rememberVersion("v1");
    expect(lastVersion()).toBe("v1");
    localStorage.setItem(LAST_VERSION_KEY, "junk");
    expect(lastVersion()).toBe("v1");
  });
});

describe("LegacySurface (a screen not yet redesigned)", () => {
  it("v1: renders its children with no wrapper", () => {
    const { container } = render(
      <StaffUiContext.Provider value={{ version: "v1", theme: "light", toggleTheme: () => {} }}>
        <LegacySurface><p id="x">old</p></LegacySurface>
      </StaffUiContext.Provider>,
    );
    expect(container.firstElementChild?.id).toBe("x");
  });

  it("v2: one full-height dark block inside the light shell", () => {
    shell("v2", "light", <LegacySurface><p>old page</p></LegacySurface>);
    const el = screen.getByText("old page").closest("[data-legacy-surface]") as HTMLElement;
    expect(el).toHaveClass("min-h-full");
    expect(el.style.flex).toBe("1 0 auto");
    expect(el.getAttribute("style")).toContain("var(--navy-950)");
  });
});

describe("full height (finding #10): a surface grows with its content, never shrinks to the viewport", () => {
  it("StaffSurface: flex 1 0 auto and at least the page height, whatever flex class a screen passes", () => {
    shell("v2", "light", <StaffSurface className="flex flex-1 flex-col"><p>tall page</p></StaffSurface>);
    const el = screen.getByText("tall page").closest(".staff-v2") as HTMLElement;
    expect(el).toHaveClass("min-h-full", "bg-ui-page");
    expect(el.style.flex).toBe("1 0 auto");
    expect(el.parentElement?.tagName).toBe("MAIN");
  });

  it("every screen's StaffSurface goes through the one component (no hand-made .staff-v2 page roots)", () => {
    const roots = Object.entries(SOURCES).filter(([f, src]) => f.startsWith("pages/") && /className=["'`][^"'`]*\bstaff-v2\b[^"'`]*min-h-/.test(src));
    expect(roots.map(([f]) => f)).toEqual([]);
  });
});

describe("every routed screen has a surface under staff_ui_v2", () => {
  const router = stripComments(SOURCES["router/index.tsx"]);
  const imports = Object.fromEntries([...router.matchAll(/import \{ ([^}]+) \} from "@\/([^"]+)"/g)]
    .flatMap(([, names, from]) => names.split(",").map((n) => [n.trim(), from]))
    // the per-route chunks: const X = page(() => import("@/pages/..."), "X")
    .concat([...router.matchAll(/const (\w+) = page\(\(\) => import\("@\/([^"]+)"\), "\1"\)/g)].map(([, n, from]) => [n, from])));
  const elements = [...router.matchAll(/element:\s*(.+?)\s*\},?\s*$/gm)].map(([, el]) => el)
    .filter((el) => !el.includes("<Navigate") && !el.includes("<LoginPage"));
  const screens = elements.map((el) => [...el.matchAll(/<([A-Z]\w+)/g)].map(([, n]) => n)
    .filter((n) => !["RequireArea", "FlagRoute", "FeatureRoute"].includes(n)).at(-1) as string);
  // the studio route resolves to its lazy page
  const fileOf = (name: string) => name === "StudioRoute" ? "pages/studio/LectureStudioPage.tsx" : `${imports[name]}.tsx`;

  // Documented: screens with no redesigned version yet. Shrinks as they get one (the course list got one in fix plan PR 4).
  const LEGACY = ["CourseEditorPage"];

  it("finds every child route", () => {
    expect(screens.length).toBeGreaterThanOrEqual(19);
    expect(screens.every(Boolean)).toBe(true);
  });

  it("each one switches on staff_ui_v2, or is a documented legacy screen kept in LegacySurface", () => {
    const legacy: string[] = [];
    for (const name of new Set(screens)) {
      const src = stripComments(SOURCES[fileOf(name)] ?? "");
      expect(src, `${name} (${fileOf(name)})`).not.toBe("");
      if (src.includes("useStaffUiVersion(")) continue;
      expect(src, `${name} has neither a v2 switch nor LegacySurface`).toMatch(new RegExp(`<LegacySurface><${name}Body />`));
      legacy.push(name);
    }
    expect(legacy.sort()).toEqual(LEGACY);
  });
});
