/**
 * GET /api/client-config/ never hangs (docs/design/redesign.md §6.2): 10 s per try, one retry, then an error, so
 * the staff_ui_v2 switch falls back to v1. A real store and the real base query; only fetch is replaced, and the
 * clock is fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { baseApi } from "./baseApi";
import { CONFIG_TIMEOUT_MS, configApi } from "./configApi";
import { liveVersion } from "@/lib/uiVersion";

vi.mock("@/store", () => ({}));

type Answer = "hang" | "fail" | Record<string, unknown>;
let answers: Answer[] = [];
const calls: string[] = [];

function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init);
  calls.push(req.url);
  const answer = answers.shift() ?? "hang";
  if (answer === "fail") return Promise.resolve(new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } }));
  if (answer === "hang") {
    return new Promise<Response>((_, reject) => {
      const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (req.signal.aborted) abort();
      req.signal.addEventListener("abort", abort);
    });
  }
  return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } }));
}

function start() {
  const store = configureStore({
    reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ accessToken: null }) },
    middleware: (gdm) => gdm().concat(baseApi.middleware),
  });
  const sub = store.dispatch(configApi.endpoints.clientConfig.initiate());
  const state = () => configApi.endpoints.clientConfig.select()(store.getState());
  const version = () => liveVersion({ ...state(), flags: state().data?.flags });
  return { state, version, done: () => sub.unwrap().catch(() => undefined), unsubscribe: () => sub.unsubscribe() };
}

const CONFIG = { slug: "fixture", brand_name: "Fixture", legal_name: "Fixture", currency: "EGP", phone_country: "EG", flags: { staff_ui_v2: true } };

beforeEach(() => {
  answers = [];
  calls.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("client config: timeout and one retry", () => {
  it("a hung first try times out after 10 s, and the retry that answers wins", async () => {
    answers = ["hang", CONFIG];
    const q = start();
    await vi.advanceTimersByTimeAsync(CONFIG_TIMEOUT_MS - 100);
    expect(calls).toHaveLength(1);
    expect(q.version()).toBe("loading");
    await vi.advanceTimersByTimeAsync(200);
    await q.done();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatch(/\/api\/client-config\/$/);
    expect(q.version()).toBe("v2");
    q.unsubscribe();
  });

  it("two hung tries end in an error after 20 s: v1", async () => {
    answers = ["hang", "hang"];
    const q = start();
    await vi.advanceTimersByTimeAsync(2 * CONFIG_TIMEOUT_MS + 100);
    await q.done();
    expect(calls).toHaveLength(2);
    expect(q.state().isError).toBe(true);
    expect(q.version()).toBe("v1");
    q.unsubscribe();
  });

  it("a server error is retried once too; an answer on the first try makes one request", async () => {
    answers = ["fail", "fail"];
    const failed = start();
    await vi.advanceTimersByTimeAsync(10);
    await failed.done();
    expect(calls).toHaveLength(2);
    expect(failed.version()).toBe("v1");
    failed.unsubscribe();

    calls.length = 0;
    answers = [{ ...CONFIG, flags: {} }];
    const ok = start();
    await vi.advanceTimersByTimeAsync(10);
    await ok.done();
    expect(calls).toHaveLength(1);
    expect(ok.version()).toBe("v2"); // no staff_ui_v2 key: the registry default is on (22 Dec 2026)
    ok.unsubscribe();
  });
});
