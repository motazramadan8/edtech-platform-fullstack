import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ExamsTab } from "./ExamsTab";

/* jsdom gives recharts no size, so the chart is stood in for: what matters is what the tab hands it.
   Made-up fixture data only. */
const h = vi.hoisted(() => ({ ticks: [] as string[], titles: [] as string[] }));
vi.mock("@/components/charts/charts", async (orig) => ({
  ...(await orig()),
  Bars: ({ data, xFormatter, tooltipTitle }: { data: { range: string }[]; xFormatter?: (v: string) => string; tooltipTitle?: (d: { range: string }) => string }) => {
    h.ticks = data.map((d) => (xFormatter ? xFormatter(d.range) : d.range));
    h.titles = data.map((d) => (tooltipTitle ? tooltipTitle(d) : d.range));
    return null;
  },
}));
vi.mock("./useReports", () => ({
  useExamsReport: () => ({
    assessment: undefined, setAssessment: () => {}, page: 1, setPage: () => {}, isLoading: false, isError: false, isFetching: false,
    data: { pass_mark: 50, totals: { attempts: 3, students: 2, avg_grade: 70, pending: 0 }, hardest_questions: [], results: [],
      distribution: [{ range: "0–9", from: 0, count: 1 }, { range: "90–100", from: 90, count: 2 }] },
  }),
}));
vi.mock("@/lib/permissions", () => ({ usePermissions: () => ({ canArea: () => false }) }));

afterEach(cleanup);

it("score ranges read low to high in a right-to-left page too: each is isolated as left-to-right", () => {
  render(<MemoryRouter><ExamsTab filters={{ days: 30 } as never} /></MemoryRouter>);
  const isolated = ["\u20660–9\u2069", "\u206690–100\u2069"];
  expect(h.ticks).toEqual(isolated);
  expect(h.titles).toEqual(isolated);
});
