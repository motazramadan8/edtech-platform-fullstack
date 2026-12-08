/**
 * GET /api/dashboard/search/ (§23a): the query is trimmed and sent as ?q=, and a section the server leaves out
 * stays absent (no access) rather than becoming an empty section (no matches).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { baseApi } from "./baseApi";
import { searchApi } from "./searchApi";

vi.mock("@/store", () => ({}));

const calls: string[] = [];
let answer: Record<string, unknown> = {};

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    calls.push(req.url);
    return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } }));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

function store() {
  return configureStore({
    reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ accessToken: null }) },
    middleware: (gdm) => gdm().concat(baseApi.middleware),
  });
}

describe("dashboard search", () => {
  it("sends the trimmed query to /api/dashboard/search/", async () => {
    answer = { q: "ali", courses: { count: 0, items: [] } };
    const s = store();
    const result = await s.dispatch(searchApi.endpoints.dashboardSearch.initiate("  ali  ")).unwrap();
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]);
    expect(url.pathname).toMatch(/\/api\/dashboard\/search\/$/);
    expect(url.searchParams.get("q")).toBe("ali");
    expect(result.courses).toEqual({ count: 0, items: [] });
    expect(result.students).toBeUndefined();
    expect(result.orders).toBeUndefined();
  });
});
