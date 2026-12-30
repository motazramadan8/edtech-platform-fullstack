/**
 * The studio preview of a VStream lecture: their player in an iframe, driven over postMessage (the same protocol as
 * the student player, frontend/src/components/video/vstreamEngine.ts; change them together). Their messages name what
 * happened in `event`. The address carries a short-lived token: it is renewed in place before it expires. A blocked
 * frame fires `load` too, so only a message from the player shows that it runs.
 */
import { contrast, mix } from "../../../../clients/brand-colors";
import type { VStreamTicket } from "@/services/studioApi";

const RENEW_AT = 0.8;
const MIN_RENEW_MS = 30_000;
const RETRY_MS = 60_000;   // a renewal that failed is asked for again, while the present address still holds
const SETTLED_MS = 800;
const BACKOFF_MS = [2_000, 6_000];   // no address: asked for again after these, then it says so
const MAX_WAIT_MS = 60_000;
const SILENT_MS = 20_000;   // no message from the player for this long after an address: it did not start

/** The page's own theme scope: the OUTERMOST `.staff-v2`. The video stage inside it is always dark, and would give the
 *  pale colour of the dark theme on a light page. */
function pageScope(host: Element): Element {
  let scope: Element | null = null;
  for (let el = host.closest(".staff-v2"); el; el = el.parentElement?.closest(".staff-v2") ?? null) scope = el;
  return scope ?? document.documentElement;
}

/** The nearest shade that is seen on their dark bar and carries their white icons: 3:1 each (as in the student player). */
function onDarkBar(hex: string): string {
  let shade = hex;
  for (let i = 1; i <= 20 && contrast(shade, "#000000") < 3; i++) shade = mix(hex, "#ffffff", i / 20);
  for (let i = 1; i <= 20 && contrast(shade, "#ffffff") < 3; i++) shade = mix(hex, "#000000", i / 20);
  return shade;
}

/** The brand colour on this page and theme, as their `color` parameter takes it: six hex digits (as brandColor in the
 *  student player). */
function brandColor(el: Element): string | null {
  const css = getComputedStyle(el);
  const value = (css.getPropertyValue("--ui-primary-ink") || css.getPropertyValue("--brand-primary")).trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? onDarkBar(value).slice(1) : null;
}

/** What a refused request says: whether asking again can help, and after how long at least (as the student player). */
function refusal(error: unknown): { final: boolean; wait: number } {
  const { status, data } = (error ?? {}) as { status?: unknown; data?: { retry_after?: unknown } };
  const after = Number(data?.retry_after);
  return {
    final: typeof status === "number" && status >= 400 && status < 500 && status !== 429,
    wait: Number.isFinite(after) && after > 0 ? after * 1000 : 0,
  };
}

export function vstreamPreview(host: HTMLElement, title: string, fetchTicket: () => Promise<VStreamTicket>,
  report: (time: { current: number; duration: number; playing: boolean }) => void, fail: () => void) {
  const scope = pageScope(host);
  let frame: HTMLIFrameElement | null = null;
  let origin = "";
  let current = 0, duration = 0, playing = false, destroyed = false, loading = false, zeroed = false, resuming = false;
  let timer: number | undefined;
  let watchdog: number | undefined;
  let zero: number | undefined;
  let color: string | null = null;
  let expires = 0;
  let tries = 0;
  let wanted = false;   // told to play while the player was being loaded again: it could not hear it

  const send = (command: "play" | "pause" | "seek", time?: number) =>
    frame?.contentWindow?.postMessage({ source: "vstream-host", command, ...(time === undefined ? {} : { time }) }, origin);

  /** `quiet`: the player on the page still works (a timed renewal): a failure is not shown, it is asked for again. */
  async function load(quiet = false) {
    if (loading || destroyed) return;
    loading = true;
    window.clearTimeout(timer);
    try {
      const ticket = await fetchTicket();
      if (destroyed) return;
      if (ticket.status !== "READY" || !ticket.embed_url) { if (quiet) retryQuietly(); else fail(); return; }
      tries = 0;
      const url = new URL(ticket.embed_url);
      color = brandColor(scope);
      if (color) url.searchParams.set("color", color);
      if (current > 1) url.searchParams.set("t", String(Math.floor(current)));
      origin = url.origin;
      if (!frame) {
        frame = document.createElement("iframe");
        frame.title = title;
        frame.allow = "autoplay; encrypted-media; picture-in-picture 'none'; fullscreen 'none'";   // as for students
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        Object.assign(frame.style, { position: "absolute", inset: "0", width: "100%", height: "100%", border: "0", pointerEvents: "auto" });   // their controls are the only ones
        host.replaceChildren(frame);
      }
      resuming = current > 1;   // loaded with a position the player has not reached yet
      window.clearTimeout(zero);
      zeroed = current > 0;
      frame.src = url.toString();
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(fail, SILENT_MS);
      expires = Date.parse(ticket.token_expires_at ?? "") || 0;
      const left = expires - Date.now();
      if (left > 0) timer = window.setTimeout(() => void load(true), Math.max(MIN_RENEW_MS, left * RENEW_AT));
    } catch (error) {
      if (destroyed) return;
      const { final, wait } = refusal(error);
      if (quiet) retryQuietly(wait);
      else if (!final && tries < BACKOFF_MS.length && wait <= MAX_WAIT_MS) {
        timer = window.setTimeout(() => void load(), Math.max(BACKOFF_MS[tries], wait));
        tries += 1;
      } else { tries = 0; fail(); }
    } finally {
      loading = false;
    }
  }

  function retryQuietly(wait = 0) {
    const after = Math.max(RETRY_MS, wait);
    if (Date.now() + after < expires) timer = window.setTimeout(() => void load(true), after);
  }

  function onMessage(e: MessageEvent) {
    if (!frame || e.origin !== origin || e.source !== frame.contentWindow) return;
    const d = e.data as { source?: unknown; version?: unknown; event?: unknown; currentTime?: unknown; duration?: unknown };
    if (!d || d.source !== "vstream-player" || d.version !== 1) return;
    window.clearTimeout(watchdog);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    const time = num(d.currentTime);
    // a reloaded player reports 0 until it has moved to `t`: that is not where the preview stands
    if (time !== undefined && !(d.event === "ready" && time < current) && !(resuming && time < 1 && d.event !== "seeked")) {
      current = time;
      resuming = false;
    }
    duration = num(d.duration) ?? duration;
    // until something moves, their bar shows the length where the time belongs: a seek to 0 once they finished loading
    if (Number(d.duration) > 0 && !zeroed && !playing) {
      window.clearTimeout(zero);
      const toZero = (left: number) => {   // and twice more while nothing moved: they do not say when they are done
        zeroed = true;
        if (playing || wanted || current !== 0) return;
        send("seek", 0);
        if (left) zero = window.setTimeout(() => toZero(left - 1), 3 * SETTLED_MS);
      };
      zero = window.setTimeout(() => toZero(2), SETTLED_MS);
    }
    if (d.event === "ready") { if (playing || wanted) send("play"); }
    else if (d.event === "play") { playing = true; wanted = false; }
    else if (d.event === "pause" || d.event === "ended") playing = false;
    else if (d.event === "error") fail();
    report({ current, duration, playing });
    if (d.event === "pause") recolor();
  }

  // The theme changed: their player takes its colour from the address only, so it is loaded again at the same second,
  // but never while it plays (then at the next pause).
  const recolor = () => { if (frame && !playing && brandColor(scope) !== color) void load(true); };
  const theme = new MutationObserver(recolor);
  // the staff tokens are scoped to `.staff-v2` and its data-staff-theme, not to <html>
  theme.observe(scope, { attributes: true });
  window.addEventListener("message", onMessage);
  void load();

  return {
    play: () => { wanted = true; send("play"); },
    pause: () => { wanted = false; send("pause"); },
    seek: (s: number) => { current = Math.max(0, s); send("seek", current); report({ current, duration, playing }); },
    destroy: () => { destroyed = true; theme.disconnect(); window.clearTimeout(timer); window.clearTimeout(watchdog); window.clearTimeout(zero); window.removeEventListener("message", onMessage); frame?.remove(); },
  };
}
