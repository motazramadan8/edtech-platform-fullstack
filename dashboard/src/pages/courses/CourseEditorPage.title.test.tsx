import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CourseEditorPage } from "./CourseEditorPage";

/* The legacy editor's top bar title: the serif stays on the current screens only. Made-up fixture data only. */
const h = vi.hoisted(() => ({ ui: "v1" as "v1" | "v2" }));
vi.mock("@/lib/uiVersion", async (orig) => ({ ...(await orig()), useStaffUiVersion: () => h.ui }));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => async () => true }));
vi.mock("@/services/settingsApi", async (orig) => ({ ...(await orig()), useGetEducationSystemsQuery: () => ({ data: [] }) }));
vi.mock("@/services/coursesApi", async (orig) => ({
  ...(await orig()),
  useGetCourseQuery: () => ({ data: { id: 3, title: "Fixture Course A", description: "", is_active: true, price: "0", education_systems: [], all_education_systems: true, created_at: "2026-01-01T00:00:00Z" }, isLoading: false }),
  useGetCourseModulesQuery: () => ({ data: [] }),
  useUpdateCourseMutation: () => [vi.fn(), {}],
  useUpdateModuleMutation: () => [vi.fn(), {}],
  useDeleteModuleMutation: () => [vi.fn(), {}],
  useCreateModuleMutation: () => [vi.fn(), {}],
  useUploadCourseThumbnailMutation: () => [vi.fn(), {}],
}));

afterEach(cleanup);

function title(ui: "v1" | "v2") {
  h.ui = ui;
  render(
    <MemoryRouter initialEntries={["/courses/3/legacy"]}>
      <Routes><Route path="/courses/:courseId/legacy" element={<CourseEditorPage />} /></Routes>
    </MemoryRouter>,
  );
  return screen.getByRole("button", { name: /Fixture Course A/ });
}

describe("legacy course editor: top bar title font", () => {
  it("keeps the serif with staff_ui_v2 off", () => {
    expect(title("v1").closest('[class*="font-[Marion]"]')).not.toBeNull();
  });
  it("takes the dashboard's font inside the v2 shell", () => {
    expect(title("v2").closest('[class*="font-[Marion]"]')).toBeNull();
  });
});
