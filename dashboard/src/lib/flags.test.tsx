/** Every dashboard feature flag on and off (backend/core/flags.py, apps "dashboard"). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { FLAG_DEFAULTS } from "./flags.gen";
import { isFlagOn } from "./flags";
import { FlagRoute } from "@/components/FlagRoute";

// These tests render the whole router: fast alone, but over 5 s when the machine runs several test suites
// at once. A longer limit for this file only; what the tests check is unchanged.
vi.setConfig({ testTimeout: 30_000 });

const h = vi.hoisted(() => ({ flags: {} as Record<string, boolean> }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: h.flags } }) }));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: ["exams", "online_sales", "student_tracking"], isLoading: false }) }));
vi.mock("@/lib/permissions", () => ({ usePermissions: () => ({ canArea: () => true, me: { full_name: "Staff", roles: [], is_superuser: false } }) }));

const store = () => configureStore({ reducer: { auth: () => ({ user: null, refreshToken: null, token: null }) } });

afterEach(cleanup);

describe("isFlagOn", () => {
  it("uses the server value, else the registry default", () => {
    expect(isFlagOn(undefined, "behavior_tracking")).toBe(FLAG_DEFAULTS.behavior_tracking);
    expect(isFlagOn({ behavior_tracking: false }, "behavior_tracking")).toBe(false);
  });
});

describe.each([true, false])("behavior_tracking = %s", (on) => {
  it("Behaviour route and sidebar link", async () => {
    h.flags = { behavior_tracking: on };
    render(
      <MemoryRouter initialEntries={["/behavior"]}>
        <Routes>
          <Route path="/" element={<p>overview</p>} />
          <Route path="/behavior" element={<FlagRoute flag="behavior_tracking"><p>behaviour page</p></FlagRoute>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText("behaviour page") !== null).toBe(on);
    expect(screen.queryByText("overview") !== null).toBe(!on);
    cleanup();

    const { Sidebar } = await import("@/components/layout/Sidebar");
    const { container } = render(<Provider store={store()}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
    expect(container.querySelector('a[href="/behavior"]') !== null).toBe(on);
    expect(container.querySelector('a[href="/courses"]')).not.toBeNull();
  });
});

it("staff_ui_v2 is on by default (owner decision 22 Dec 2026); a server can still turn it off", () => {
  expect(FLAG_DEFAULTS.staff_ui_v2).toBe(true);
  expect(isFlagOn(undefined, "staff_ui_v2")).toBe(true);
  expect(isFlagOn({ staff_ui_v2: false }, "staff_ui_v2")).toBe(false);
});

it("pronunciation_reference is off until the server turns it on (its page and the way to it: SpeakingQuestionPage.test.tsx)", () => {
  expect(isFlagOn(undefined, "pronunciation_reference")).toBe(false);
  expect(isFlagOn({ pronunciation_reference: true }, "pronunciation_reference")).toBe(true);
});

it("every dashboard flag in the registry is covered by this file", () => {
  expect(Object.keys(FLAG_DEFAULTS)).toEqual(["behavior_tracking", "pronunciation_reference", "staff_ui_v2"]);
});
