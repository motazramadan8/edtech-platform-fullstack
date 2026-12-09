/**
 * Brand plumbing in the v2 shells (design audit finding #11, fix plan PR 5): the staff nav shows the client's own
 * icon mark (it showed a fixed shield for every client), through the brand plugin's "virtual:brand-iconmark".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { StaffSideNav } from "./StaffSideNav";

vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }));
// the nav reads the installed modules (flags PR 5): every gated module ON, as on an --all install
vi.mock("@/services/featuresApi", () => ({
  useFeaturesQuery: () => ({ data: ["exams", "online_sales", "student_tracking"], isLoading: false }),
}));
vi.mock("@/lib/permissions", () => ({ usePermissions: () => ({ canArea: () => true, me: { full_name: "Staff", roles: ["Teacher"], is_superuser: false } }) }));
vi.mock("@/services/reportsApi", async (orig) => ({ ...(await orig()), useGetOverviewQuery: () => ({ data: undefined }) }));
afterEach(() => cleanup());

const store = () => configureStore({ reducer: { auth: () => ({ user: null, refreshToken: "r", token: "t" }) } });

describe("staff nav brand", () => {
  it.each([false, true])("the client's icon mark (collapsed: %s), no fixed symbol", (collapsed) => {
    localStorage.setItem("staffNavCollapsed", collapsed ? "1" : "0");
    render(<Provider store={store()}><MemoryRouter><StaffSideNav /></MemoryRouter></Provider>);
    const nav = screen.getByTestId("staff-side-nav");
    const mark = nav.querySelector("img[data-brand-mark]") as HTMLImageElement;
    expect(mark.getAttribute("src")).toBe("/test-iconmark.svg");
    expect(mark).toHaveAttribute("alt", "");
    expect(nav.querySelector(".lucide-shield-check")).toBeNull();
  });
});

interface Plugin { resolveId: (id: string) => string | null; load: (id: string) => string | null }
type BrandIconmark = (clientDir: string, brand: { assets: { iconmark: string } }) => Plugin;

describe("the brand plugin's icon mark module (clients/vite-brand-plugin.ts)", async () => {
  // loaded through Vite's glob: the plugin uses Node APIs that this app's type-check does not include
  const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
  const clients = `${cwd.replace(/\/dashboard\/?$/, "")}/clients`;
  const loaders = import.meta.glob("../../../../../clients/vite-brand-plugin.ts");
  const mod = (await Object.values(loaders)[0]()) as { brandIconmark: BrandIconmark; ICONMARK_MODULE: string };

  it.each([["_template", "/iconmark.svg"], ["captain-english", "/logos/iconmark.png"]])("%s: one URL import of %s", (slug, file) => {
    const p = mod.brandIconmark(`${clients}/${slug}`, { assets: { iconmark: file } });
    const id = p.resolveId(mod.ICONMARK_MODULE) as string;
    expect(id).toBe(`\0${mod.ICONMARK_MODULE}`);
    expect(p.resolveId("something-else")).toBeNull();
    expect(p.load(id)).toBe(`export { default } from ${JSON.stringify(`${clients}/${slug}/public/student${file}?url`)};`);
  });

  it("a missing icon mark stops the build with a clear message", () => {
    expect(() => mod.brandIconmark(`${clients}/_template`, { assets: { iconmark: "/nope.svg" } }))
      .toThrow("brand.assets iconmark (/nope.svg) not found in public/student/");
  });
});
