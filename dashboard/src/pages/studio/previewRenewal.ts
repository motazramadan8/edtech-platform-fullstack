/**
 * Renewing the studio preview's signed video URL while it plays (SEC-7; the student player does the same in
 * frontend/src/components/video/sourceRenewal.ts). The server signs it for one hour (MEDIA_VIDEO_SIGNED_URL_TTL).
 * A fresh URL is fetched (the studio lecture endpoint, its own checks) and swapped into the same <video>:
 *  - on a timer, RENEW_AFTER_MS after the URL was issued (restarted after every renewal);
 *  - once, when a media request is refused. If the renewed URL fails again before it plays, the error shows.
 */
export const RENEW_AFTER_MS = 50 * 60 * 1000;
export const RETRY_AFTER_MS = 60 * 1000;
const MAX_TIMER_RETRIES = 5;

export interface PreviewRenewal {
  start(): void;
  /** A media request was refused. Resolves true when a fresh URL was swapped in (once per failure streak). */
  onFailure(): Promise<boolean>;
  /** The swapped URL plays: a later failure may renew again. */
  recovered(): void;
  stop(): void;
}

export function createPreviewRenewal({ fetchSrc, apply, renewAfterMs = RENEW_AFTER_MS }: {
  /** A fresh signed URL of the same kind, or null. */
  fetchSrc: () => Promise<string | null>;
  /** Swap it into the player without remounting; false when it cannot. */
  apply: (src: string) => boolean;
  renewAfterMs?: number;
}): PreviewRenewal {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inflight: Promise<boolean> | null = null;
  let retriedOnFailure = false;
  let timerRetries = 0;
  let stopped = false;

  const arm = (ms: number) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(() => { void renew("timer"); }, ms);
  };

  function renew(reason: "timer" | "failure"): Promise<boolean> {
    if (inflight) return inflight;
    inflight = (async () => {
      const src = await fetchSrc().catch(() => null);
      if (stopped) return false;
      if (!src || !apply(src)) {
        if (reason === "timer" && timerRetries++ < MAX_TIMER_RETRIES) arm(RETRY_AFTER_MS);
        return false;
      }
      timerRetries = 0;
      arm(renewAfterMs);
      return true;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    start: () => { timerRetries = 0; arm(renewAfterMs); },
    onFailure: () => {
      if (stopped || retriedOnFailure) return Promise.resolve(false);
      retriedOnFailure = true;
      return renew("failure");
    },
    recovered: () => { retriedOnFailure = false; },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}
