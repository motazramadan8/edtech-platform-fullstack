/**
 * Student behavior tracking SDK.
 * Records all student interactions and flushes them to the backend in batches.
 * Started for signed-in students by <TrackerBridge /> (components/TrackerBridge.tsx).
 */

interface TrackEvent {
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
}

// The same limit as MAX_EVENTS_PER_BATCH in backend/tracking/views.py.
const MAX_BATCH = 200;

class BehaviorTracker {
  private sessionId: string;
  private queue: TrackEvent[] = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleStart: number | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private config: Required<TrackerConfig>;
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
      event_type,
      page: window.location.pathname,
      metadata,
      timestamp: this.now(),
    });
  }

  private async flush() {
    if (this.queue.length === 0) return;
    const token = this.config.getToken();
    if (!token) return;

    // The server refuses a batch above MAX_BATCH, so send in chunks. What it could not take now (offline, expired
    // token, rate limit, server error) goes back to the front of the queue for the next flush.
    const pending = this.queue.splice(0, this.queue.length);
    let sent = 0;
    while (sent < pending.length) {
      try {
        const res = await fetch(`${this.config.apiUrl}/api/tracking/track/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ session_id: this.sessionId, events: pending.slice(sent, sent + MAX_BATCH) }),
        });
        if (res.status === 401 || res.status === 429 || res.status >= 500) break;
      } catch {
        break;
      }
      sent += MAX_BATCH;
    }
    if (sent < pending.length) this.queue = pending.slice(sent).concat(this.queue);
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
    this.push("session_start", { referrer: document.referrer });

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
    // keepalive fetch, which survives page unload and allows the Authorization header.
    this.onUnload = () => {
      this.push("session_end", {});
      const token = this.config.getToken();
      if (!token || this.queue.length === 0) return;
      const batch = this.queue.splice(0, this.queue.length);
      fetch(`${this.config.apiUrl}/api/tracking/track/`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ session_id: this.sessionId, events: batch.slice(-MAX_BATCH) }),
      }).catch(() => { /* page is going away */ });
    };
    window.addEventListener("pagehide", this.onUnload, { signal });

    this.resetIdleTimer();
    this.flushTimer = setInterval(() => this.flush(), this.config.flushInterval);
  }

  stop() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.intervals.forEach(clearInterval);
    this.intervals = [];
    this.abort.abort(); // detaches every listener added in start()
    this.flush();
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
