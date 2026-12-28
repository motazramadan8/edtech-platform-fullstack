/**
 * Student behavior tracking SDK.
 * Records all student interactions and flushes them to the backend in batches.
 * Started for signed-in students by <TrackerBridge /> (components/TrackerBridge.tsx).
 */

import { deviceClass } from "./deviceClass";

interface TrackEvent {
  /** random; the server stores an event with the same id once, so sending again is always safe */
  event_id: string;
  event_type: string;
  page: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

interface TrackerConfig {
  apiUrl: string;
  idleThreshold?: number;   // seconds before idle (default 30)
  flushInterval?: number;   // ms between batch flushes (default 10000)
  getToken: () => string | null;
  /** Whose events these are. Events that could not be sent are kept in this browser under this id only, so that on a
   *  shared computer they are never sent as another student's. Without it nothing is kept after the page closes. */
  userId?: number;
}

// The same limit as MAX_EVENTS_PER_BATCH in backend/tracking/views.py.
const MAX_BATCH = 200;
// Browsers refuse a keepalive request above 64 KiB (all of them together), so the last request stays well below it.
const MAX_UNLOAD_BYTES = 50_000;

/** An event with the session it was recorded in: kept events are sent later, still under their own session. */
interface Queued {
  session: string;
  event: TrackEvent;
  /** the storage entry that holds it; undefined: only in memory so far */
  entry?: string;
}

/** getRandomValues also works on plain http, randomUUID does not. */
const newEventId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

// How often new events are written to storage: what a crash or a killed tab can cost.
const KEEP_EVERY_MS = 2000;

/** Unsent events, kept in this browser until the server has them. Each write is an entry of its own, so an entry is
 *  small and never rewritten; it is removed when all its events were accepted. Reading removes nothing. */
const storePrefix = (userId: number) => `behaviourQueue:${userId}:`;

function readKept(userId: number): Queued[] {
  const found: Queued[] = [];
  try {
    const entries = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
      .filter((k): k is string => k !== null && k.startsWith(storePrefix(userId))).sort();
    for (const entry of entries) {
      try {
        const events: unknown = JSON.parse(localStorage.getItem(entry) ?? "");
        if (!Array.isArray(events)) throw new Error("not a list");
        for (const q of events) if (typeof q?.session === "string" && typeof q?.event?.event_type === "string") found.push({ session: q.session, event: q.event, entry });
      } catch {
        localStorage.removeItem(entry);   // damaged: it can never be sent
      }
    }
  } catch { /* storage blocked */ }
  return found;
}

/** Writes events as one entry. If the browser has no room, scroll events are left out first (many, and worth least), then
 *  the oldest half until the rest fits; what is left out stays in memory and is still sent if the page lives. */
function keep(userId: number, events: Queued[]) {
  const entry = `${storePrefix(userId)}${Date.now().toString().padStart(15, "0")}-${newEventId().slice(0, 8)}`;
  let rest = events;
  while (rest.length > 0) {
    try {
      localStorage.setItem(entry, JSON.stringify(rest.map(({ session, event }) => ({ session, event }))));
      for (const q of rest) q.entry = entry;
      break;
    } catch {
      const important = rest.filter((q) => q.event.event_type !== "scroll");
      rest = important.length < rest.length ? important : rest.slice(Math.ceil(rest.length / 2));
    }
  }
  if (rest.length < events.length) console.warn(`[tracker] no room to keep ${events.length - rest.length} events`);
}

/** The student a JWT was issued to; null when it cannot be read. */
function tokenUser(token: string): number | null {
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { user_id?: unknown };
    const id = Number(claims.user_id);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/** A 400 about the whole batch, not about one of its events (TrackEventView). */
async function isInvalidSession(res: Response): Promise<boolean> {
  try {
    return ((await res.json()) as { detail?: unknown }).detail === "invalid session";
  } catch {
    return false;
  }
}

class BehaviorTracker {
  private sessionId: string;
  private queue: Queued[] = [];
  /** Taken by the running flush and not yet accepted by the server. */
  private inFlight = new Set<Queued>();
  private flushing = false;
  private keepTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleStart: number | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private config: Required<Omit<TrackerConfig, "userId">> & { userId?: number };
  private intervals: ReturnType<typeof setInterval>[] = [];
  private onUnload: (() => void) | null = null;
  private abort = new AbortController();

  constructor(config: TrackerConfig) {
    this.sessionId = this.generateSessionId();
    this.config = {
      idleThreshold: 30,
      flushInterval: 10000,
      ...config,
    };
  }

  private generateSessionId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  private now() {
    return new Date().toISOString();
  }

  push(event_type: string, metadata: Record<string, unknown> = {}) {
    this.queue.push({
      session: this.sessionId,
      event: { event_id: newEventId(), event_type, page: window.location.pathname, metadata, timestamp: this.now() },
    });
  }

  /** The access token, unless it already belongs to the next student who signed in on this browser. */
  private token(): string | null {
    const token = this.config.getToken();
    const owner = token && this.config.userId !== undefined ? tokenUser(token) : null;
    return owner !== null && owner !== this.config.userId ? null : token;
  }

  private post(events: Queued[], token: string, keepalive = false) {
    return fetch(`${this.config.apiUrl}/api/tracking/track/`, {
      method: "POST",
      ...(keepalive ? { keepalive } : {}),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ session_id: events[0].session, events: events.map((q) => q.event) }),
    });
  }

  /** Sends one batch (same session, at most MAX_BATCH). False: stop for now, what was not accepted stays in flight. */
  private async send(events: Queued[]): Promise<boolean> {
    const token = this.token();
    if (!token) return false;
    let status: number;
    try {
      const res = await this.post(events, token);
      if (res.ok) {
        this.done(events);
        return true;
      }
      status = res.status;
      if (status === 400 && await isInvalidSession(res)) {
        this.renameSession(events[0].session);
        return false;
      }
    } catch {
      return false;   // offline
    }
    // One bad event makes the server refuse the whole batch: halve it until only that event is left, and drop just it.
    if ((status === 400 || status === 413) && events.length > 1) {
      const half = Math.ceil(events.length / 2);
      return (await this.send(events.slice(0, half))) && (await this.send(events.slice(half)));
    }
    if (status === 400) {
      console.warn(`[tracker] the server refused a "${events[0].event.event_type}" event`);
      this.done(events);
      return true;
    }
    return false;   // expired token, not allowed, rate limit, server error: all of it is sent again later
  }

  /** The server will never take this session id (it belongs to someone else), whatever the events: they go under a new
   *  one with the next flush. */
  private renameSession(from: string) {
    const to = this.generateSessionId();
    for (const q of [...this.inFlight, ...this.queue]) if (q.session === from) q.session = to;
    if (this.sessionId === from) this.sessionId = to;
  }

  private async flush() {
    if (this.flushing || this.queue.length === 0 || !this.token()) return;
    this.flushing = true;
    const pending = this.queue.splice(0, this.queue.length);
    pending.forEach((q) => this.inFlight.add(q));
    let start = 0;
    while (start < pending.length) {
      let end = start + 1;
      while (end < pending.length && end - start < MAX_BATCH && pending[end].session === pending[start].session) end++;
      if (!(await this.send(pending.slice(start, end)))) break;
      start = end;
    }
    // Back to the front of the queue; without those the closing page's last request brought meanwhile.
    this.queue = pending.filter((q) => this.inFlight.has(q)).concat(this.queue);
    this.inFlight.clear();
    this.flushing = false;
  }

  /** The server has these, or will never take them: forget them, and each storage entry nothing else is waiting in. */
  private done(events: Queued[]) {
    const gone = new Set(events);
    for (const q of events) this.inFlight.delete(q);
    this.queue = this.queue.filter((q) => !gone.has(q));
    const entries = new Set(events.map((q) => q.entry).filter((e) => e !== undefined));
    for (const q of [...this.inFlight, ...this.queue]) if (q.entry !== undefined) entries.delete(q.entry);
    try { for (const e of entries) localStorage.removeItem(e); } catch { /* sent again, and the server ignores them */ }
  }

  /** Writes what is only in memory to storage. */
  private keepNew() {
    if (this.config.userId === undefined) return;
    const fresh = [...this.inFlight, ...this.queue].filter((q) => q.entry === undefined);
    if (fresh.length > 0) keep(this.config.userId, fresh);
  }

  private resetIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);

    if (this.idleStart !== null) {
      const idleDuration = Math.round((Date.now() - this.idleStart) / 1000);
      this.push("idle_end", { idle_duration: idleDuration });
      this.idleStart = null;
    }

    this.idleTimer = setTimeout(() => {
      this.idleStart = Date.now();
      this.push("idle_start", { threshold: this.config.idleThreshold });
    }, this.config.idleThreshold * 1000);
  }

  start() {
    const signal = this.abort.signal;
    if (this.config.userId !== undefined) this.queue = readKept(this.config.userId);
    this.push("session_start", { referrer: document.referrer, device: deviceClass(navigator.userAgent, navigator.maxTouchPoints || 0) });

    const activity = () => this.resetIdleTimer();
    document.addEventListener("mousemove", activity, { passive: true, signal });
    document.addEventListener("keydown", activity, { passive: true, signal });
    document.addEventListener("touchstart", activity, { passive: true, signal });
    document.addEventListener("scroll", () => {
      activity();
      this.push("scroll", { y: Math.round(window.scrollY), height: document.body.scrollHeight });
    }, { passive: true, signal });

    document.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      this.push("click", {
        tag: target.tagName,
        id: target.id || undefined,
        text: target.textContent?.slice(0, 50) || undefined,
      });
    }, { signal });

    document.addEventListener("contextmenu", () => {
      this.push("right_click", {});
    }, { signal });

    document.addEventListener("copy", () => {
      this.push("copy_text", { selected: window.getSelection()?.toString().slice(0, 100) });
    }, { signal });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.push("tab_blur", {});
        void this.flush(); // the page is still alive here; on close/reload it may not be
      } else {
        this.push("tab_focus", {});
      }
    }, { signal });

    // DevTools detection via window size
    let devtoolsOpen = false;
    this.intervals.push(setInterval(() => {
      const threshold = 160;
      const isOpen =
        window.outerWidth - window.innerWidth > threshold ||
        window.outerHeight - window.innerHeight > threshold;
      if (isOpen && !devtoolsOpen) {
        devtoolsOpen = true;
        this.push("devtools_open", {});
      }
      if (!isOpen && devtoolsOpen) devtoolsOpen = false;
    }, 2000));

    // Page view on route changes (for SPAs)
    let lastPage = window.location.pathname;
    this.intervals.push(setInterval(() => {
      if (window.location.pathname !== lastPage) {
        lastPage = window.location.pathname;
        this.push("page_view", { path: lastPage });
      }
    }, 500));

    // Initial page view
    this.push("page_view", { path: window.location.pathname });

    // Session end on unload. sendBeacon can't carry the JWT (the API answered 401), so use a
    // keepalive fetch, which survives page unload and allows the Authorization header. It takes the newest events of
    // this session that fit in one request. Everything is in storage BEFORE it: once the page is gone nobody learns
    // whether it arrived. What did arrive is forgotten if the page is still there to see it, else the next visit sends it
    // again and the server ignores it. A page the browser only froze simply goes on.
    this.onUnload = () => {
      this.push("session_end", {});
      this.keepNew();
      const all = [...this.inFlight, ...this.queue];
      let from = all.length;
      let bytes = 0;
      while (from > 0 && all.length - from < MAX_BATCH && all[from - 1].session === this.sessionId) {
        bytes += new TextEncoder().encode(JSON.stringify(all[from - 1].event)).length + 1;
        if (bytes > MAX_UNLOAD_BYTES) break;
        from--;
      }
      const last = all.slice(from);
      const token = this.token();
      if (!token || last.length === 0) return;
      this.post(last, token, true).then((res) => { if (res.ok) this.done(last); }, () => { /* kept already */ });
    };
    window.addEventListener("pagehide", this.onUnload, { signal });

    this.resetIdleTimer();
    this.flushTimer = setInterval(() => this.flush(), this.config.flushInterval);
    this.keepTimer = setInterval(() => this.keepNew(), KEEP_EVERY_MS);
  }

  stop() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.keepTimer) clearInterval(this.keepTimer);
    this.intervals.forEach(clearInterval);
    this.intervals = [];
    this.abort.abort(); // detaches every listener added in start()
    // Signed out: no token any more, or a last request that fails. What is left waits for this student's next visit.
    this.keepNew();
    void this.flush();
  }

  trackVideo(videoElement: HTMLVideoElement, metadata: Record<string, unknown> = {}) {
    let watchStart: number | null = null;
    videoElement.addEventListener("play", () => {
      watchStart = Date.now();
      this.push("video_play", { ...metadata, currentTime: videoElement.currentTime });
    });
    videoElement.addEventListener("pause", () => {
      const duration = watchStart ? Math.round((Date.now() - watchStart) / 1000) : 0;
      watchStart = null;
      this.push("video_pause", { ...metadata, duration, currentTime: videoElement.currentTime });
    });
    videoElement.addEventListener("seeked", () => {
      this.push("video_seek", { ...metadata, currentTime: videoElement.currentTime });
    });
    videoElement.addEventListener("ended", () => {
      const duration = watchStart ? Math.round((Date.now() - watchStart) / 1000) : 0;
      watchStart = null;
      this.push("video_complete", { ...metadata, duration, totalDuration: Math.round(videoElement.duration) });
    });
  }
}

let tracker: BehaviorTracker | null = null;

export function initTracker(config: TrackerConfig) {
  if (tracker) tracker.stop();
  tracker = new BehaviorTracker(config);
  tracker.start();
  return tracker;
}

export function stopTracker() {
  tracker?.stop();
  tracker = null;
}

export function getTracker() {
  return tracker;
}

export function trackQuizStart(assessmentId: number, title: string) {
  tracker?.push("quiz_start", { assessment_id: assessmentId, title });
}

export function trackQuizSubmit(assessmentId: number, title: string, duration: number) {
  tracker?.push("quiz_submit", { assessment_id: assessmentId, title, duration });
}

export function trackExamStart(assessmentId: number, title: string) {
  tracker?.push("exam_start", { assessment_id: assessmentId, title });
}

export function trackExamSubmit(assessmentId: number, title: string, duration: number) {
  tracker?.push("exam_submit", { assessment_id: assessmentId, title, duration });
}
