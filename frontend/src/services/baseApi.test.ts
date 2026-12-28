import { configureStore } from "@reduxjs/toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* An access token lasts 30 minutes. A refresh that does not get through (server error, no connection) must not sign the
   user out; only a refused refresh ends the session. */
const redirect = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", async (load) => ({ ...(await load<object>()), hardRedirectToLogin: redirect }));

const { baseApi } = await import("./baseApi");
const { default: authReducer, setCredentials } = await import("@/features/auth/authSlice");
const { storeRefresh } = await import("@/lib/authSession");
const api = baseApi.injectEndpoints({ endpoints: (b) => ({ probe: b.query<{ ok: boolean }, void>({ query: () => "/api/probe/" }) }) });

let refresh: () => Promise<Response>;
let refreshed: boolean;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function call() {
  const store = configureStore({ reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer }, middleware: (d) => d().concat(baseApi.middleware) });
  store.dispatch(setCredentials({ token: "a1" }));
  return { store, run: () => store.dispatch(api.endpoints.probe.initiate(undefined, { forceRefetch: true })) };
}

beforeEach(() => {
  refreshed = false;
  redirect.mockReset();
  storeRefresh({ refresh: "r1" });
  vi.stubGlobal("fetch", vi.fn(async (r: Request) => {
    if (r.url.includes("token/refresh")) { const answer = await refresh(); refreshed = answer.ok; return answer; }
    return refreshed ? json(200, { ok: true }) : json(401, { detail: "expired" });
  }));
});
afterEach(async () => { vi.unstubAllGlobals(); localStorage.clear(); await new Promise((r) => setTimeout(r, 1)); }); // the shared refresh is let go a tick later

describe("a token refresh that does not get through", () => {
  it.each([
    ["500", () => Promise.resolve(json(500, {})), 500],
    ["503 with an HTML page", () => Promise.resolve(new Response("<html>", { status: 503 })), "PARSING_ERROR"],
    ["429", () => Promise.resolve(json(429, {})), 429],
    ["no connection", () => Promise.reject(new TypeError("down")), "FETCH_ERROR"],
  ])("%s: still signed in, the caller gets that error (not the 401), and the next call works", async (_n, answer, status) => {
    refresh = answer;
    const { store, run } = call();
    const first = await run();
    expect(first.error).toMatchObject({ status });
    expect(store.getState().auth.token).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
    refresh = () => Promise.resolve(json(200, { access: "a2", refresh: "r2" }));
    await new Promise((r) => setTimeout(r, 1));
    expect((await run()).data).toEqual({ ok: true });
  });
  it("refused because another tab renewed it in the same moment: the token that tab stored is used", async () => {
    let asked = 0;
    refresh = () => {
      if (++asked > 1) return Promise.resolve(json(200, { access: "a3", refresh: "r3" }));
      storeRefresh({ refresh: "r2" });   // the other tab
      return Promise.resolve(json(401, {}));
    };
    const { store, run } = call();
    expect((await run()).data).toEqual({ ok: true });
    expect(asked).toBe(2);
    expect(store.getState().auth.token).toBe("a3");
    expect(redirect).not.toHaveBeenCalled();
  });
  it("waits for another tab that is renewing, then uses the token it stored", async () => {
    let free: () => void = () => {};
    const other = new Promise<void>((r) => { free = r; });
    vi.stubGlobal("navigator", { ...navigator, locks: { request: async (_n: string, _o: unknown, run: () => Promise<unknown>) => { await other; return run(); } } });
    const sent: unknown[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (r: Request) => { if (r.url.includes("token/refresh")) sent.push(await r.clone().json()); return real(r); });
    refresh = () => Promise.resolve(json(200, { access: "a3", refresh: "r3" }));
    const { run } = call();
    const asked = run();
    await new Promise((r) => setTimeout(r, 5));
    expect(sent).toEqual([]);
    storeRefresh({ refresh: "r2" });   // the other tab is done
    free();
    expect((await asked).data).toEqual({ ok: true });
    expect(sent).toEqual([{ refresh: "r2" }]);
  });
  it.each([401, 400, 403])("refused with %i: the session is over", async (status) => {
    refresh = () => Promise.resolve(json(status, {}));
    const { store, run } = call();
    await run();
    expect(store.getState().auth.token).toBeFalsy();
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});
