/**
 * Where the studio sends a video, and whether the staff token may go with it.
 *
 * Rule (PR #41 review NOTE 6): the staff JWT is sent ONLY to the API's own origin (scheme, host and port), and only
 * for a "proxy" ticket (an upload through Django). A proxy ticket pointing anywhere else is refused. Any other ticket
 * mode (a future presigned storage URL, R2) never carries the token: presigned URLs need none.
 */
export interface TicketLike { mode: string; url: string }

export function uploadTarget(ticket: TicketLike, apiBase: string): { url: string; withToken: boolean } {
  const apiOrigin = new URL(apiBase).origin;
  let target: URL;
  try {
    target = new URL(ticket.url, apiOrigin + "/");
  } catch {
    throw new Error("upload ticket URL is invalid: refusing to send to an unknown origin");
  }
  if (ticket.mode !== "proxy") return { url: target.href, withToken: false };
  if (target.origin !== apiOrigin || (target.protocol !== "https:" && target.protocol !== "http:")) {
    throw new Error(`upload ticket points at another origin (${target.origin}); the staff token is only sent to ${apiOrigin}`);
  }
  return { url: target.href, withToken: true };
}
