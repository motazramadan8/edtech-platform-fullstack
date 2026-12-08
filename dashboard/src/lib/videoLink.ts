/**
 * Lecture video links (backend courses/video.py). Lecture video sources are YouTube links (or another https link) and
 * uploads; Vimeo is no longer one. The server refuses a new or changed Vimeo link; this mirrors it in the forms so
 * staff see why before saving. An existing Vimeo lecture keeps its stored link (`previous`), so other edits still work.
 */
/** By host, like the server (is_retired_host): vimeo.com or any subdomain, any case or path. */
export function isVimeoLink(url: string): boolean {
  try {
    const host = new URL((url ?? "").trim()).hostname.toLowerCase();
    return host === "vimeo.com" || host.endsWith(".vimeo.com");
  } catch {
    return false;
  }
}

/** True when `url` would set a lecture to Vimeo (a Vimeo link that is not the lecture's stored one). */
export function isRetiredVideoLink(url: string, previous?: string | null): boolean {
  return isVimeoLink(url) && (url ?? "").trim() !== (previous ?? "").trim();
}
