import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryAssessment } from "@/types/library";

const calls = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), release: vi.fn() }));
vi.mock("@/services/libraryApi", async (orig) => {
  const hook = (fn: (a: unknown) => unknown) => () => [(a: unknown) => ({ unwrap: () => Promise.resolve(fn(a)) }), { isLoading: false }];
  return { ...(await orig<object>()), useCreateLibraryItemMutation: hook(calls.create), useUpdateLibraryItemMutation: hook(calls.update),
    useReleaseAssessmentDetailsMutation: hook(calls.release) };
});
vi.mock("react-redux", async (orig) => ({ ...(await orig<object>()), useDispatch: () => vi.fn() }));
vi.mock("@/lib/suspension", async (orig) => ({ ...(await orig<object>()), useReadOnly: () => false }));
vi.mock("@/pages/studio/access", () => ({ useCanOpenStudio: () => false }));

import { EditDialog } from "./LibraryPage";
import { toLocalInput } from "./resultsDetail";
import { t } from "@/i18n";

const exam = (over: Partial<LibraryAssessment> = {}) => ({
  id: 7, title: "Final", description: "", is_active: true, usage_count: 1, assessment_type: "EXAM", time_limit: null, reveal_answers: "AFTER_SUBMIT",
  results_detail: "IMMEDIATE", results_detail_at: null, results_released_at: null, details_hidden: false, ...over,
}) as unknown as LibraryAssessment;
const save = () => fireEvent.click(screen.getByRole("button", { name: t("library.save") }));
const sent = () => Object.fromEntries((calls.update.mock.calls[0][0] as { body: FormData }).body.entries());
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

it("saving another field sends nothing about the answer details", async () => {
  render(<EditDialog kind="assessment" item={exam({ results_detail: "ON_RELEASE", details_hidden: true })} onClose={() => {}} />);
  save();
  await waitFor(() => expect(calls.update).toHaveBeenCalled());
  expect(Object.keys(sent()).filter((k) => k.startsWith("results_"))).toEqual([]);
});

it("a date is sent as the moment the teacher chose", async () => {
  render(<EditDialog kind="assessment" item={exam()} onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText(t("library.resultsDetail.label")), { target: { value: "AFTER_DATE" } });
  fireEvent.change(screen.getByLabelText(t("library.resultsDetail.date")), { target: { value: "2027-01-05T18:30" } });
  save();
  await waitFor(() => expect(calls.update).toHaveBeenCalled());
  expect(sent()).toMatchObject({ results_detail: "AFTER_DATE", results_detail_at: new Date("2027-01-05T18:30").toISOString() });
  expect(toLocalInput(sent().results_detail_at as string)).toBe("2027-01-05T18:30");
});

it("'Show now' is offered only while the saved setting hides them, and then says since when", async () => {
  calls.release.mockReturnValue(exam({ results_detail: "ON_RELEASE", details_hidden: false, results_released_at: "2027-01-05T10:00:00Z" }));
  const { unmount } = render(<EditDialog kind="assessment" item={exam()} onClose={() => {}} />);
  expect(screen.queryByRole("button", { name: t("library.resultsDetail.showNow") })).toBeNull();
  unmount();
  render(<EditDialog kind="assessment" item={exam({ results_detail: "ON_RELEASE", details_hidden: true })} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: t("library.resultsDetail.showNow") }));
  expect(await screen.findByRole("status")).toHaveTextContent("2027");
  expect(calls.release).toHaveBeenCalledWith(7);
  expect(screen.queryByRole("button", { name: t("library.resultsDetail.showNow") })).toBeNull();
});

it("one setting: an exam that never shows the correct answers opens on that choice, and the old field is not sent", async () => {
  render(<EditDialog kind="assessment" item={exam({ results_detail: "NO_ANSWERS", reveal_answers: "NEVER" })} onClose={() => {}} />);
  const select = screen.getByLabelText(t("library.resultsDetail.label")) as HTMLSelectElement;
  expect([select.value, select.options.length]).toEqual(["NO_ANSWERS", 4]);
  fireEvent.change(select, { target: { value: "IMMEDIATE" } });
  save();
  await waitFor(() => expect(calls.update).toHaveBeenCalled());
  expect(sent()).toMatchObject({ results_detail: "IMMEDIATE" });
  expect(sent()).not.toHaveProperty("reveal_answers");
});

it("a cleared date is not saved as if it were gone; the retake hint shows only where a retake is possible", async () => {
  render(<EditDialog kind="assessment" item={exam({ results_detail: "AFTER_DATE", results_detail_at: "2027-01-05T10:00:00Z", max_attempts: 1 })} onClose={() => {}} />);
  expect(screen.queryByText(t("library.resultsDetail.retakes"))).toBeNull();
  fireEvent.change(screen.getByLabelText(t("library.resultsDetail.date")), { target: { value: "" } });
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent(t("library.resultsDetail.dateMissing"));
  expect(calls.update).not.toHaveBeenCalled();
  cleanup();
  render(<EditDialog kind="assessment" item={exam({ results_detail: "ON_RELEASE", max_attempts: null })} onClose={() => {}} />);
  expect(screen.getByText(t("library.resultsDetail.retakes"))).toBeInTheDocument();
});
