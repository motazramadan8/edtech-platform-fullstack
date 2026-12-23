import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { StaffTreeNode } from "@/types/library";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
const node = (id: number, kind: StaffTreeNode["kind"], title: string, children: StaffTreeNode[] = []): StaffTreeNode =>
  ({ placement_id: id, kind, order: 0, item: { id, title, is_active: true }, children });
const TREE = [node(1, "module", "Unit A", [node(2, "lecture", "Lecture A"), node(3, "assessment", "Gate exam")]), node(4, "document", "Notes")];

vi.mock("@/services/libraryApi", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetCourseTreeQuery: () => ({ data: { course_id: 5, items: TREE } }),
  apiErrorMessage: (e: unknown) => String(e),
}));
vi.mock("@/services/coursesApi", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useGetEnrollmentsQuery: () => ({ data: { results: [] } }) }));
vi.mock("@/services/locksApi", () => ({
  useGetCourseLocksQuery: () => ({ data: [], isLoading: false }),
  useCreateLockMutation: () => [(b: unknown) => { h.create(b); return { unwrap: async () => ({}) }; }, { isLoading: false }],
  useUpdateLockMutation: () => [h.update],
  useDeleteLockMutation: () => [vi.fn()],
  useGetLockOverridesQuery: () => ({ data: [] }),
  useAddLockOverrideMutation: () => [vi.fn()],
  useRevokeLockOverrideMutation: () => [vi.fn()],
}));
vi.mock("@/lib/suspension", () => ({ useReadOnly: () => false }));
vi.mock("@/components/WriteAction", () => ({ WriteAction: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { LocksTab } from "./LocksTab";
import { flattenTree } from "./lockTree";

afterEach(cleanup);

describe("exam locks tab", () => {
  it("flattens the tree in reading order with depth", () => {
    expect(flattenTree(TREE).map((f) => `${f.depth}:${f.kind}:${f.title}`)).toEqual(["0:module:Unit A", "1:lecture:Lecture A", "1:assessment:Gate exam", "0:document:Notes"]);
  });

  it("creates a rule with the chosen exam, items and minimum score; refuses an empty choice", async () => {
    render(<LocksTab courseId={5} />);
    fireEvent.click(screen.getByRole("button", { name: /Create lock/ }));
    await waitFor(() => expect(screen.getAllByText("Choose an exam")).toHaveLength(2));   // the option and the message
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /Create lock/ }));
    expect(await screen.findByText("Choose at least one item to lock.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Notes/));
    fireEvent.click(screen.getByLabelText(/Lecture A/));
    fireEvent.change(screen.getByPlaceholderText(/just submitting/), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: /Create lock/ }));
    await waitFor(() => expect(h.create).toHaveBeenCalledWith({
      courseId: 5, assessment: 3, min_score_pct: 60,
      targets: [{ kind: "lecture", id: 2 }, { kind: "document", id: 4 }],
    }));
  });
});
