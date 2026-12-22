/* The course builder's students tab (enrollments of one course) pages on the server with the kit pager, the page in
   the URL (demo feedback G). Made-up fixture data only. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Course } from "@/types";
import { currentSearch, LocationProbe, nextPage, pager } from "@/test/pager";

const h = vi.hoisted(() => ({ args: [] as unknown[] }));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({ data: { id: 1, is_superuser: true, can_manage_staff: true, roles: [], permissions: [] }, isLoading: false }),
}));
vi.mock("@/services/coursesApi", async (orig) => ({
  ...(await orig()),
  useGetEnrollmentsQuery: (arg: { page: number }) => {
    h.args.push(arg);
    return { data: { count: 45, page: arg.page, next: null, previous: null, results: [
      { id: 1, student_name: "Fixture Student", user_phone: "01000000001", source: "ADMIN", source_display: "Admin grant", created_at: "2026-01-03T00:00:00Z" },
    ] }, isLoading: false, isFetching: false };
  },
  useGrantEnrollmentMutation: () => [vi.fn(), { isLoading: false }],
  useRevokeEnrollmentMutation: () => [vi.fn()],
  useExtendEnrollmentMutation: () => [vi.fn()],
}));

import { StudentsTab } from "./StudentsTab";

afterEach(() => { cleanup(); h.args = []; });

describe("course students tab: server pagination", () => {
  it("the kit pager asks for page 2 (kept in the URL); a search goes back to page 1", () => {
    render(<MemoryRouter><StudentsTab course={{ id: 3, title: "Fixture course", price: "0.00" } as Course} /><LocationProbe /></MemoryRouter>);
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(h.args.at(-1)).toEqual({ course: 3, search: undefined, page: 2 });
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.change(screen.getByRole("textbox", { name: "Search enrolled students" }), { target: { value: "fix" } });
    expect(h.args.at(-1)).toEqual({ course: 3, search: "fix", page: 1 });
    expect(currentSearch().get("page")).toBeNull();
  });
});
