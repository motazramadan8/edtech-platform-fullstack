import type { FetchVStreamTicket } from './vstreamEngine'
/**
 * Renewing a lecture's signed video URLs while it plays (SEC-7).
 *
 * The server signs video URLs for one hour (MEDIA_VIDEO_SIGNED_URL_TTL): the HLS playlist token, the AES key URL
 * and every segment URL, or the signed MP4. So that a long lecture keeps playing, the player asks the server for a
 * fresh grant (GET /api/courses/<c>/lectures/<l>/playback/, the lecture's own access checks) and swaps it into the
 * same <video> at the same position:
 *  - on a timer, RENEW_AFTER_MS after the URLs were issued (restarted after every renewal);
 *  - once, when a media request is refused (the timer did not run: a sleeping laptop, a throttled background tab).
 *    If the renewed source fails again before it plays, the player shows its usual error.
 */
import { createContext } from 'react'

export interface SignedSource { hls?: string | null; url?: string | null }

/**
 * Fresh signed URLs for the lecture on screen, provided by the lecture page (PlaybackRenewal). Without a provider
 * the player never renews (exactly the player as it was).
 */
export const PlaybackRenewalContext = createContext<(() => Promise<SignedSource | null>) | null>(null)

/** 50 minutes: ten minutes before the one-hour grant ends. */
export const RENEW_AFTER_MS = 50 * 60 * 1000
/** A timed renewal that failed (network blip) is tried again this much later, a few times. */
export const RETRY_AFTER_MS = 60 * 1000
const MAX_TIMER_RETRIES = 5

export interface SourceRenewal {
  /** (Re)start the timer: call when the current URLs were issued. */
  start(): void
  /** A media request was refused. Resolves true when a fresh source was swapped in (once per failure streak). */
  onFailure(): Promise<boolean>
  /** The swapped source plays: a later failure may renew again. */
  recovered(): void
  stop(): void
}

export function createSourceRenewal({ fetchSource, apply, renewAfterMs = RENEW_AFTER_MS }: {
  /** Fresh URLs from the server, or null when there are none (no access any more, no stream). */
  fetchSource: () => Promise<SignedSource | null>
  /** Swap the source into the player without remounting it; false when the player cannot use it. */
  apply: (source: SignedSource) => boolean
  renewAfterMs?: number
}): SourceRenewal {
  let timer: ReturnType<typeof setTimeout> | undefined
  let inflight: Promise<boolean> | null = null
  let retriedOnFailure = false
  let timerRetries = 0
  let stopped = false

  const arm = (ms: number) => {
    clearTimeout(timer)
    if (!stopped) timer = setTimeout(() => { void renew('timer') }, ms)
  }

  function renew(reason: 'timer' | 'failure'): Promise<boolean> {
    if (inflight) return inflight
    inflight = (async () => {
      const source = await fetchSource().catch(() => null)
      if (stopped) return false
      if (!source || (!source.hls && !source.url) || !apply(source)) {
        if (reason === 'timer' && timerRetries++ < MAX_TIMER_RETRIES) arm(RETRY_AFTER_MS)
        return false
      }
      timerRetries = 0
      arm(renewAfterMs)
      return true
    })().finally(() => { inflight = null })
    return inflight
  }

  return {
    start: () => { timerRetries = 0; arm(renewAfterMs) },
    onFailure: () => {
      if (stopped || retriedOnFailure) return Promise.resolve(false)
      retriedOnFailure = true
      return renew('failure')
    },
    recovered: () => { retriedOnFailure = false },
    stop: () => { stopped = true; clearTimeout(timer) },
  }
}

/** VStream lectures: asks the server for this student's player address (components/video/vstreamEngine.ts). */
export const VStreamTicketContext = createContext<FetchVStreamTicket | null>(null)
