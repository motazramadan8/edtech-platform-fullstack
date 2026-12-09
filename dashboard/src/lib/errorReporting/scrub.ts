/**
 * Privacy rules for browser error reports (docs/ERROR_MONITORING.md): the browser twin of the backend's
 * `scrub()` in backend/core/error_tracking.py. Pure functions, no SDK import, so they are unit-tested on their own.
 *
 * An event keeps: the error (type, message, stack with script paths), the page path, and a short trail of
 * breadcrumbs. It never keeps: a user, a query string or fragment, a token in a URL path, an e-mail address or
 * phone-like number in text, request headers, cookies or bodies, `extra` data (a rejected plain object's
 * serialised content: response bodies), tags, typed values, or console output other than errors.
 * The backend applies the same rules (backend/core/error_tracking.py): change both together.
 *
 * The same file lives in frontend/ and dashboard/ (src/lib/errorReporting/scrub.ts): change both together.
 */
import type { Breadcrumb, ErrorEvent } from "@sentry/browser";

/** What replaces a token in a URL path, an e-mail address or a phone number. */
export const REDACTED = "[redacted]";

/** Characters of free text kept (and scanned): bounds the regex work, whatever an error message holds. */
export const MAX_TEXT = 8192;

/**
 * A path segment that is an authorisation token: a long base64url run, a Django-signed value (contains ':',
 * or '%3A' once URL-encoded) or a JWT-like a.b.c. Over-redacting a long slug is the accepted cost.
 */
export function looksLikeToken(segment: string): boolean {
  return (
    /^[A-Za-z0-9_-]{24,}$/.test(segment) ||
    /:|%3a/i.test(segment) ||
    /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(segment)
  );
}

/**
 * A URL path with its tokens replaced. Always the segment after `/hls/` (encrypted HLS playback,
 * /api/courses/hls/<token>/…) and after `/media/f/` (signed files, /api/media/f/<token>/): those views are
 * open to anyone holding the token. Any other segment that looks like a token, too.
 */
function scrubPath(path: string): string {
  const parts = path.split("/");
  return parts
    .map((seg, i) => {
      if (!seg) return seg;
      const routeToken = parts[i - 1] === "hls" || (parts[i - 1] === "f" && parts[i - 2] === "media");
      return routeToken || looksLikeToken(seg) ? REDACTED : seg;
    })
    .join("/");
}

/** The URL without its query string and fragment, and with every token in its path redacted. */
export function scrubUrl(url: string): string {
  const capped = url.slice(0, MAX_TEXT);
  const cut = capped.search(/[?#]/);
  const bare = cut === -1 ? capped : capped.slice(0, cut);
  const origin = /^((?:blob:)?[a-z][a-z0-9+.-]{0,31}:\/\/[^/]*)(.*)$/is.exec(bare);
  return origin ? origin[1] + scrubPath(origin[2]) : scrubPath(bare);
}

// A URL inside free text (an error message, a breadcrumb message): absolute ("https://host/p?x") or a path
// ("/api/x?y"), up to the next space, quote or bracket. The scheme is bounded and may not start inside a word
// (group 1, the character before it: a capture rather than a lookbehind, for older Safari), so a failed match
// costs at most 32 steps: no quadratic backtracking on hostile text.
export const URL_IN_TEXT =
  /(^|[^a-z0-9+.-])([a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'`<>()[\]{},;]+)|\/[^\s"'`<>()[\]{},;]+/gi;
const EMAIL = /(^|[^A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Nine or more digits, optionally after "+" and separated by single spaces or hyphens: Egyptian mobile and
// landline numbers in any common spelling (not dates: 2026-12-09 has eight digits).
const PHONE = /\+?\d(?:[\s-]?\d){8,}/g;

/**
 * Free text, at most MAX_TEXT characters, with every URL scrubbed (scrubUrl) and every e-mail address and
 * phone-like number replaced by [redacted]. The rest of the text is kept as written.
 */
export function scrubText(text: string): string {
  const cut = text.length > MAX_TEXT;
  const out = text
    .slice(0, MAX_TEXT)
    .replace(URL_IN_TEXT, (match: string, before: string | undefined, url: string | undefined) =>
      url === undefined ? scrubUrl(match) : before + scrubUrl(url),
    )
    .replace(EMAIL, `$1${REDACTED}`)
    .replace(PHONE, REDACTED);
  return cut ? `${out} [truncated]` : out;
}

type Data = Record<string, unknown>;

function pick(data: Data | undefined, keys: string[], urls: string[]): Data | undefined {
  if (!data) return undefined;
  const out: Data = {};
  for (const key of keys) {
    const value = data[key];
    if (value === undefined) continue;
    out[key] = urls.includes(key) && typeof value === "string" ? scrubUrl(value) : value;
  }
  return out;
}

/**
 * beforeBreadcrumb. Returns null to drop the breadcrumb.
 * - console: errors only; their arguments (data) are dropped, the URLs in the message are scrubbed (the rest of
 *   the text is kept as written);
 * - ui.* (DOM; not recorded at all, `dom: false` in sentry.ts): dropped;
 * - fetch / xhr: method, URL (scrubbed) and status code only: no bodies, body sizes or headers;
 * - navigation: from / to, scrubbed;
 * - every other breadcrumb keeps no data.
 */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  const category = crumb.category ?? "";
  if (category === "console" && crumb.level !== "error") return null;
  if (category.startsWith("ui.")) return null;
  const out: Breadcrumb = { ...crumb };
  if (typeof out.message === "string") out.message = scrubText(out.message);
  if (category === "fetch" || category === "xhr") {
    out.data = pick(crumb.data, ["method", "url", "status_code"], ["url"]);
  } else if (category === "navigation") {
    out.data = pick(crumb.data, ["from", "to"], ["from", "to"]);
  } else {
    delete out.data;
  }
  return out;
}

// The top-level event fields that leave the browser; everything else (user, extra, tags, contexts other than
// react, request headers/cookies/query/body, transaction, fingerprint, …) is dropped.
const EVENT_KEYS = [
  "event_id", "timestamp", "level", "platform", "release", "environment", "dist", "sdk", "type", "message",
  "exception", "breadcrumbs",
] as const;

/**
 * beforeSend. Builds the event from an allowlist (EVENT_KEYS). `pageUrl` is the page the error happened on
 * (window.location.href): the request keeps only its scrubbed URL. The only context kept is the React component
 * stack an error boundary attaches.
 */
export function scrubEvent(event: ErrorEvent, pageUrl?: string): ErrorEvent {
  const out = {} as ErrorEvent;
  for (const key of EVENT_KEYS) {
    if (event[key] !== undefined) (out as unknown as Record<string, unknown>)[key] = event[key];
  }
  if (pageUrl) out.request = { url: scrubUrl(pageUrl) };
  const componentStack = event.contexts?.react?.componentStack;
  if (typeof componentStack === "string") out.contexts = { react: { componentStack } };
  if (typeof out.message === "string") out.message = scrubText(out.message);
  for (const ex of out.exception?.values ?? []) {
    if (typeof ex.value === "string") ex.value = scrubText(ex.value);
    for (const frame of ex.stacktrace?.frames ?? []) {
      if (typeof frame.abs_path === "string") frame.abs_path = scrubUrl(frame.abs_path);
      if (typeof frame.filename === "string") frame.filename = scrubUrl(frame.filename);
      delete frame.vars;
    }
    if (ex.mechanism?.data) delete ex.mechanism.data;
  }
  if (out.breadcrumbs) {
    out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb).filter((b): b is Breadcrumb => b !== null);
  }
  return out;
}
