import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: unknown[] = [];
let answer: () => Promise<unknown> = () => Promise.resolve({});
let me: { id: number } | undefined = { id: 1 };
let examsOn = true;
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/lib/features", () => ({ useModuleOn: () => examsOn }));
vi.mock("@/services/authApi", () => ({ useMeQuery: () => ({ data: me }) }));
vi.mock("@/services/coursesApi", () => {
  const submit = (args: unknown) => { sent.push(args); return { unwrap: () => answer() }; };
  return { useSubmitAssessmentMutation: () => [submit] };
});
const { UnsentExams } = await import("./UnsentExams");

const LEFT = { duration_seconds: 60, answers: { 1: { selected_choice_ids: [12], text_answer: "" } }, sitting_key: "a".repeat(32) };
const keep = (user: number, course: number, exam: number) => localStorage.setItem(`examUnsent:${user}:${course}:${exam}`, JSON.stringify(LEFT));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const page = (path = "/dashboard") => render(<MemoryRouter initialEntries={[path]}><UnsentExams /></MemoryRouter>);
const notes = () => [...document.querySelectorAll("[data-unsent-exam]")].map((e) => e.getAttribute("data-unsent-exam"));

beforeEach(() => {
  localStorage.clear(); localStorage.setItem("sessionUserId", "1");
  sent.length = 0; answer = () => Promise.resolve({}); me = { id: 1 }; examsOn = true;
  vi.useFakeTimers(); vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("exam answers that wait in the browser go out from any page", () => {
  it("each exam's own, with a link to the results once they are in", async () => {
    keep(1, 3, 10); keep(1, 4, 11);
    page(); await pass(0);
    expect(sent).toEqual(expect.arrayContaining([{ courseId: 3, assessmentId: 10, ...LEFT }, { courseId: 4, assessmentId: 11, ...LEFT }]));
    expect(sent).toHaveLength(2);
    expect(notes()).toEqual(["sent", "sent"]);
    expect(screen.getAllByRole("link")[0]).toHaveAttribute("href", "/results");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("examUnsent"))).toEqual([]);
  });
  it("two sittings of one exam: one line, both sent", async () => {
    keep(1, 3, 10);
    localStorage.setItem(`examUnsent:1:3:10:${"b".repeat(32)}`, JSON.stringify({ ...LEFT, sitting_key: "b".repeat(32) }));
    page(); await pass(0); await pass(0);
    expect(sent.map((s) => (s as typeof LEFT).sitting_key)).toEqual(["a".repeat(32), "b".repeat(32)]);
    expect(notes()).toEqual(["sent"]);
  });
  it("keeps trying, says so, and links to the exam", async () => {
    keep(1, 3, 10);
    answer = () => Promise.reject({ status: "FETCH_ERROR" });
    page(); await pass(0);
    expect(notes()).toEqual(["retrying"]);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/courses/3/assessments/10");
    await pass(2100); expect(sent).toHaveLength(2);
    expect(localStorage.getItem("examUnsent:1:3:10")).not.toBeNull();
  });
  it("a refusal shows the server's reason once and stops", async () => {
    keep(1, 3, 10);
    answer = () => Promise.reject({ status: 403, data: { detail: "closed", code: "closed" } });
    page(); await pass(60_000);
    expect(sent).toHaveLength(1);
    expect(notes()).toEqual(["refused"]);
    expect(screen.getByText("closed")).toBeInTheDocument();
  });
  it("not taken for now (service paused): kept, quiet, and not asked again on every page", async () => {
    keep(1, 7, 70);
    answer = () => Promise.reject({ status: 403, data: { detail: "paused", code: "service_suspended" } });
    page(); await pass(60_000);
    expect(notes()).toEqual([]);
    cleanup(); page("/courses"); await pass(60_000);
    expect(sent).toHaveLength(1);
    expect(localStorage.getItem("examUnsent:1:7:70")).not.toBeNull();
  });
  it("never another student's, nor before the account is known, nor on an exam page, nor while exams are off", async () => {
    keep(2, 3, 10);
    page(); await pass(1000);
    cleanup(); localStorage.clear(); localStorage.setItem("sessionUserId", "1"); keep(1, 3, 10);
    me = undefined; page(); await pass(1000); cleanup();
    me = { id: 2 }; page(); await pass(1000); cleanup();
    me = { id: 1 }; page("/courses/3/assessments/10"); await pass(1000); cleanup();
    examsOn = false; page(); await pass(1000);
    expect(sent).toEqual([]);
    expect(notes()).toEqual([]);
  });
});
