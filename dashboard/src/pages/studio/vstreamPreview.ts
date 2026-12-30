/**
 * The studio preview of a VStream lecture: their player in an iframe, driven over postMessage. The dashboard's side of
 * the protocol in frontend/src/components/video/vstreamEngine.ts (the student player); change them together. The
 * address carries a short-lived token: it is renewed before it expires, or when the player says it can recover.
 */
import type { VStreamTicket } from "@/services/studioApi";

const RENEW_AT = 0.8;
const MIN_RENEW_MS = 30_000;

export function vstreamPreview(host: HTMLElement, title: string, fetchTicket: () => Promise<VStreamTicket>,
  report: (time: { current: number; duration: number; playing: boolean }) => void, fail: () => void) {
  let frame: HTMLIFrameElement | null = null;
  let origin = "";
  let current = 0, duration = 0, playing = false, destroyed = false, loading = false;
  let timer: number | undefined;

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
    const d = e.data as { source?: unknown; version?: unknown; type?: unknown; currentTime?: unknown; duration?: unknown; recoverable?: unknown };
    if (!d || d.source !== "vstream-player" || d.version !== 1) return;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    current = num(d.currentTime) ?? current;
    duration = num(d.duration) ?? duration;
    if (d.type === "ready") { if (playing) send("play"); }
    else if (d.type === "play") playing = true;
    else if (d.type === "pause" || d.type === "ended") playing = false;
    else if (d.type === "vstream:security_event" && d.recoverable === true) void load();
    else if (d.type === "error") fail();
    report({ current, duration, playing });
  }

  window.addEventListener("message", onMessage);
  void load();

  return {
    play: () => send("play"),
    pause: () => send("pause"),
    seek: (s: number) => { current = Math.max(0, s); send("seek", current); report({ current, duration, playing }); },
    destroy: () => { destroyed = true; window.clearTimeout(timer); window.removeEventListener("message", onMessage); frame?.remove(); },
  };
}
