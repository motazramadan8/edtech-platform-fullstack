/**
 * The studio preview of a VStream lecture: their player in an iframe, driven over postMessage (the same protocol as
 * the student player, frontend/src/components/video/vstreamEngine.ts; change them together). Their messages name what
 * happened in `event`. The address carries a short-lived token: it is renewed in place before it expires. A blocked
 * frame fires `load` too, so only a message from the player shows that it runs.
 */
import type { VStreamTicket } from "@/services/studioApi";

const RENEW_AT = 0.8;
const MIN_RENEW_MS = 30_000;
const SILENT_MS = 20_000;   // no message from the player for this long after an address: it did not start

export function vstreamPreview(host: HTMLElement, title: string, fetchTicket: () => Promise<VStreamTicket>,
  report: (time: { current: number; duration: number; playing: boolean }) => void, fail: () => void) {
  let frame: HTMLIFrameElement | null = null;
  let origin = "";
  let current = 0, duration = 0, playing = false, destroyed = false, loading = false;
  let timer: number | undefined;
  let watchdog: number | undefined;

  const send = (command: "play" | "pause" | "seek", time?: number) =>
    frame?.contentWindow?.postMessage({ source: "vstream-host", command, ...(time === undefined ? {} : { time }) }, origin);

  async function load() {
    if (loading || destroyed) return;
    loading = true;
    window.clearTimeout(timer);
    try {
      const ticket = await fetchTicket();
      if (destroyed) return;
      if (ticket.status !== "READY" || !ticket.embed_url) { fail(); return; }
      const url = new URL(ticket.embed_url);
      url.searchParams.set("controls", "0");   // ours only
      if (current > 1) url.searchParams.set("t", String(Math.floor(current)));
      origin = url.origin;
      if (!frame) {
        frame = document.createElement("iframe");
        frame.title = title;
        frame.allow = "autoplay; fullscreen; encrypted-media";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.setAttribute("tabindex", "-1");
        Object.assign(frame.style, { position: "absolute", inset: "0", width: "100%", height: "100%", border: "0", pointerEvents: "none" });
        host.replaceChildren(frame);
      }
      frame.src = url.toString();
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(fail, SILENT_MS);
      const left = Date.parse(ticket.token_expires_at ?? "") - Date.now();
      if (left > 0) timer = window.setTimeout(() => void load(), Math.max(MIN_RENEW_MS, left * RENEW_AT));
    } catch {
      if (!destroyed) fail();
    } finally {
      loading = false;
    }
  }

  function onMessage(e: MessageEvent) {
    if (!frame || e.origin !== origin || e.source !== frame.contentWindow) return;
    const d = e.data as { source?: unknown; version?: unknown; event?: unknown; currentTime?: unknown; duration?: unknown };
    if (!d || d.source !== "vstream-player" || d.version !== 1) return;
    window.clearTimeout(watchdog);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    current = num(d.currentTime) ?? current;
    duration = num(d.duration) ?? duration;
    if (d.event === "ready") { if (playing) send("play"); }
    else if (d.event === "play") playing = true;
    else if (d.event === "pause" || d.event === "ended") playing = false;
    else if (d.event === "error") fail();
    report({ current, duration, playing });
  }

  window.addEventListener("message", onMessage);
  void load();

  return {
    play: () => send("play"),
    pause: () => send("pause"),
    seek: (s: number) => { current = Math.max(0, s); send("seek", current); report({ current, duration, playing }); },
    destroy: () => { destroyed = true; window.clearTimeout(timer); window.clearTimeout(watchdog); window.removeEventListener("message", onMessage); frame?.remove(); },
  };
}
