/**
 * Sends a video straight to VStream (TUS 1.0.0), as in VStream's own browser example: the ticket's URL is an upload that
 * already exists, so ask where it stands (HEAD) and send the rest in 10 MiB pieces (PATCH). A dropped connection goes on
 * from the last piece that arrived. The staff token is NEVER sent there: the URL itself is the permission.
 */
export const CHUNK_BYTES = 10 * 1024 * 1024;
const RETRY_DELAYS = [0, 2000, 5000, 10000];
const STALL_MS = 60_000;   // nothing moved for this long: drop the request and ask where the upload stands

export class TusError extends Error {
  /** `gone`: the upload no longer exists there, start a new one; `network`: gave up after the retries */
  readonly kind: "gone" | "refused" | "network" | "bad_url";
  constructor(kind: "gone" | "refused" | "network" | "bad_url") {
    super(kind);
    this.kind = kind;
  }
}

/** https, or the API's own origin (the local demo's stand-in, which may be plain http). */
export function tusUrl(url: string, apiBase: string): string {
  let target: URL;
  try { target = new URL(url); } catch { throw new TusError("bad_url"); }
  if (target.protocol !== "https:" && target.origin !== new URL(apiBase).origin) throw new TusError("bad_url");
  return target.href;
}

interface Options {
  onProgress: (pct: number) => void;
  signal: AbortSignal;
  /** the browser went offline (the upload waits, however long) or came back */
  onOffline?: (offline: boolean) => void;
  stallMs?: number;
  delays?: number[];
  chunkBytes?: number;
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  const stop = () => { clearTimeout(id); reject(signal.reason); };
  const id = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  signal.addEventListener("abort", stop, { once: true });
});

const online = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const done = () => { window.removeEventListener("online", back); signal.removeEventListener("abort", stop); };
  const back = () => { done(); resolve(); };
  const stop = () => { done(); reject(signal.reason); };
  window.addEventListener("online", back);
  signal.addEventListener("abort", stop);
  if (signal.aborted) stop(); else if (navigator.onLine) back();
});

export async function tusUpload(url: string, file: File, { onProgress, signal, onOffline, stallMs = STALL_MS, delays = RETRY_DELAYS, chunkBytes = CHUNK_BYTES }: Options): Promise<void> {
  // XMLHttpRequest, because fetch cannot say how much of a piece has left: on a slow line one piece takes minutes
  const request = async (method: "HEAD" | "PATCH", headers: Record<string, string> = {}, body?: Blob, onSent?: (bytes: number) => void) => {
    const res = await new Promise<{ status: number; ok: boolean; offset: string | null }>((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return; }
      const xhr = new XMLHttpRequest();
      const stop = () => { xhr.abort(); reject(signal.reason); };
      let timer: ReturnType<typeof setTimeout>;
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => { signal.removeEventListener("abort", stop); xhr.abort(); reject(new Error("stalled")); }, stallMs); };
      signal.addEventListener("abort", stop, { once: true });
      xhr.open(method, url);
      for (const [k, v] of Object.entries({ "Tus-Resumable": "1.0.0", ...headers })) xhr.setRequestHeader(k, v);
      if (onSent) xhr.upload.onprogress = (e) => { alive(); onSent(e.loaded); };
      xhr.onload = () => resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, offset: xhr.getResponseHeader("Upload-Offset") });
      xhr.onerror = () => reject(new Error("network"));
      xhr.onloadend = () => { clearTimeout(timer); signal.removeEventListener("abort", stop); };
      alive();
      xhr.send(body);
    });
    if (res.status === 404 || res.status === 410) throw new TusError("gone");
    // 409: the offset moved, 423: locked by a request that is still ending, 429 and 5xx: later. All are asked again.
    if (res.status >= 400 && res.status < 500 && ![409, 423, 429].includes(res.status)) throw new TusError("refused");
    if (!res.ok) throw new Error(`status ${res.status}`);
    return res;
  };
  const offsetOf = (res: { offset: string | null }) => {
    const n = Number(res.offset ?? NaN);
    if (!Number.isInteger(n) || n < 0 || n > file.size) throw new Error("no offset");
    return n;
  };
  const report = (bytes: number) => onProgress(Math.floor((Math.min(bytes, file.size) / file.size) * 100));
  let failures = 0;
  let offset: number | null = null;   // null: ask the server
  for (;;) {
    try {
      if (offset === null) offset = offsetOf(await request("HEAD"));
      report(offset);
      if (offset >= file.size) return;
      const from = offset;
      const next = offsetOf(await request("PATCH", { "Upload-Offset": String(from), "Content-Type": "application/offset+octet-stream" },
        file.slice(from, from + chunkBytes), (sent) => report(from + sent)));
      if (next <= offset) throw new Error("no progress");
      offset = next;
      failures = 0;
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if (e instanceof TusError) throw e;
      if (!navigator.onLine) {   // no retry is spent on a line that is known to be down
        onOffline?.(true);
        await online(signal);
        onOffline?.(false);
        offset = null;
        continue;
      }
      if (failures >= delays.length) throw new TusError("network");
      await wait(delays[failures++], signal);
      offset = null;
    }
  }
}
