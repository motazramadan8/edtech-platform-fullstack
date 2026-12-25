import { afterEach, describe, expect, it, vi } from "vitest";
import { tusUpload, tusUrl } from "./tusUpload";

/** a TUS server that keeps the bytes, behind XMLHttpRequest; `plan` may break single requests */
function server(size: number, plan: (n: number, method: string) => "ok" | "drop" | "lost" | "hang" | number = () => "ok") {
  const s = { got: 0, calls: [] as { method: string; headers: Record<string, string>; xhr: { withCredentials: boolean } }[] };
  vi.stubGlobal("XMLHttpRequest", class {
    status = 0; withCredentials = false; upload: { onprogress?: (e: { loaded: number }) => void } = {};
    onload?: () => void; onerror?: () => void; onloadend?: () => void;
    private method = ""; private headers: Record<string, string> = {}; private offset: string | null = null; private dead = false;
    open(method: string) { this.method = method; }
    setRequestHeader(k: string, v: string) { this.headers[k] = v; }
    getResponseHeader(k: string) { return k === "Upload-Offset" ? this.offset : null; }
    abort() { this.dead = true; }
    send(body?: Blob) {
      s.calls.push({ method: this.method, headers: this.headers, xhr: this });
      const what = plan(s.calls.length, this.method);
      if (what === "hang") return;
      queueMicrotask(() => {
        if (this.dead) return;
        let failed = what === "drop";
        if (typeof what === "number") this.status = what;
        else if (!failed) {
          this.status = this.method === "HEAD" ? 200 : 204;
          if (this.method === "PATCH") {
            this.upload.onprogress?.({ loaded: body!.size / 2 });
            if (Number(this.headers["Upload-Offset"]) !== s.got) this.status = 409;
            else s.got = Math.min(size, s.got + body!.size);
          }
          this.offset = String(s.got);
          failed = what === "lost";   // the bytes arrived, the answer did not
        }
        if (failed) this.onerror?.(); else this.onload?.();
        this.onloadend?.();
      });
    }
  });
  return s;
}
const file = (n: number) => new File([new Uint8Array(n)], "a.mp4");
const run = (n: number, extra = {}) => {
  const seen: number[] = [];
  return { seen, done: tusUpload("https://ingest.test/files/1", file(n), { onProgress: (p) => seen.push(p), signal: new AbortController().signal, delays: [0, 0], chunkBytes: 10, ...extra }) };
};
afterEach(() => vi.unstubAllGlobals());

describe("tusUpload", () => {
  it("asks for the offset, sends the pieces in order, and never sends the staff token", async () => {
    const s = server(25);
    const { seen, done } = run(25);
    await done;
    expect(s.got).toBe(25);
    expect(s.calls.map((c) => c.method)).toEqual(["HEAD", "PATCH", "PATCH", "PATCH"]);
    expect(seen).toEqual([0, 20, 40, 60, 80, 90, 100]);   // also inside a piece
    for (const c of s.calls) {
      expect(Object.keys(c.headers).map((k) => k.toLowerCase())).not.toContain("authorization");
      expect(c.xhr.withCredentials).toBe(false);
      expect(c.headers["Tus-Resumable"]).toBe("1.0.0");
    }
  });

  it("goes on from the last piece that arrived, also when only the answer was lost", async () => {
    for (const how of ["drop", "lost", 503, 423] as const) {
      const s = server(25, (n) => (n === 3 ? how : "ok"));
      await run(25).done;
      expect(s.got).toBe(25);
      expect(s.calls.filter((c) => c.method === "HEAD")).toHaveLength(2);
    }
  });

  it("gives up after the retries, and at once on a dead or refused upload", async () => {
    server(25, () => "drop");
    await expect(run(25).done).rejects.toMatchObject({ kind: "network" });
    for (const [status, kind] of [[404, "gone"], [410, "gone"], [403, "refused"]] as const) {
      const s = server(25, () => status);
      await expect(run(25).done).rejects.toMatchObject({ kind });
      expect(s.calls).toHaveLength(1);
    }
  });

  it("stops when cancelled in the middle of a piece", async () => {
    server(25, (n) => (n === 2 ? "hang" : "ok"));
    const ctl = new AbortController();
    const { done } = run(25, { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 10);
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
  });

  it("stops when cancelled while waiting to retry", async () => {
    server(25, () => "drop");
    const ctl = new AbortController();
    const { done } = run(25, { signal: ctl.signal, delays: [60_000] });
    setTimeout(() => ctl.abort(), 10);
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
  });

  it("waits while the browser is offline without spending a retry, then goes on", async () => {
    const line = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const s = server(25, (n) => (n === 3 ? "drop" : "ok"));
    const offline: boolean[] = [];
    const { done } = run(25, { delays: [], onOffline: (v: boolean) => offline.push(v) });
    await vi.waitFor(() => expect(offline).toEqual([true]));
    expect(s.calls).toHaveLength(3);
    line.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await done;
    expect(offline).toEqual([true, false]);
    expect(s.got).toBe(25);
    line.mockRestore();
  });

  it("a request that stands still is dropped and the upload goes on", async () => {
    const s = server(25, (n) => (n === 2 ? "hang" : "ok"));
    await run(25, { stallMs: 20 }).done;
    expect(s.got).toBe(25);
    expect(s.calls.map((c) => c.method).slice(0, 4)).toEqual(["HEAD", "PATCH", "HEAD", "PATCH"]);
  });

  it("accepts https or the API's own origin only", () => {
    expect(tusUrl("https://ingest.test/files/1", "http://127.0.0.1:8000")).toBe("https://ingest.test/files/1");
    expect(tusUrl("http://127.0.0.1:8000/api/vstream/demo-tus/1/", "http://127.0.0.1:8000")).toContain("demo-tus");
    for (const bad of ["http://ingest.test/files/1", "javascript:alert(1)", "files/1"]) expect(() => tusUrl(bad, "http://127.0.0.1:8000")).toThrow("bad_url");
  });
});
