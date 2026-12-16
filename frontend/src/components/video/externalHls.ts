import type { SignedSource } from './sourceRenewal'

/**
 * An external lecture URL that is an HLS playlist (its path ends in `.m3u8`, any query string ignored), such as a
 * video provider's signed stream. It plays through hls.js like an upload's stream (before this, it went to
 * `video.src`, which only Safari plays). Any other external URL keeps going to `video.src`.
 */
export function isHlsUrl(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    return new URL(url, 'https://x.invalid').pathname.toLowerCase().endsWith('.m3u8')
  } catch {
    return false
  }
}

/** The player source of an EXTERNAL "other URL" lecture: an HLS playlist as `hls`, anything else as `url`. */
export function externalSource(url: string | null | undefined): SignedSource {
  return isHlsUrl(url) ? { hls: url, url: null } : { hls: null, url: url ?? null }
}
