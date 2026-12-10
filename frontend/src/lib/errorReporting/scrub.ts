/**
 * Privacy rules for browser error reports (docs/ERROR_MONITORING.md): the browser twin of the backend's
 * `scrub()` in backend/core/error_tracking.py. Pure functions, no SDK import, so they are unit-tested on their own.
 *
 * An event keeps: the error (type, message, stack with script paths), the page path, and a short trail of
 * breadcrumbs. It never keeps: a user, a user:password@ in a URL, a query string or fragment, a token in a URL
 * path, an e-mail address or phone-like number in text, request headers, cookies or bodies, `extra` data (a
 * rejected plain object's serialised content: response bodies), tags, typed values, or console output other than
 * errors.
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

// user:password@ (PR 178 follow-up). A password may hold characters that end a URL in text (; , ( ) ' or a space)
// or that start a path, query or fragment (/ ? #), so the userinfo is found from the "://" to the next "@", not
// from the URL's parsed authority. What lies between is a userinfo unless its start reads as host[:port] followed
// by / ? # or a space: then the "@" belongs to a path, a query or later text (/users/@me, ?mail=a@b, "... bob@x").
// Residual: a password whose part before the first / ? # or space reads as host[:port] (all digits: "u:1234/5@h")
// is kept, and so is anything after an unencoded "@" inside a password ("u:p@ss@h" keeps "ss@").
const HOST_PORT = /^(?:\[[0-9A-Fa-f:.]*\]|[A-Za-z0-9.-]*)(?::[0-9]*)?$/;
const AUTHORITY_END = /[/?# \t\n\r\f\v]/;

/** candidate: what lies between "://" and the next "@". A user:password, unless it reads as host[:port] first. */
function isUserinfo(candidate: string): boolean {
  const end = candidate.search(AUTHORITY_END);
  return end === -1 || !HOST_PORT.test(candidate.slice(0, end));
}

/**
 * The URL without its user:password@ part ("redis://:secret@redis:6379/0" becomes "redis://redis:6379/0"), query
 * string and fragment, and with every token in its path redacted.
 */
export function scrubUrl(url: string): string {
  const capped = url.slice(0, MAX_TEXT);
  const scheme = /^(?:blob:)?[a-z][a-z0-9+.-]{0,31}:\/\//i.exec(capped);
  let rest = scheme ? capped.slice(scheme[0].length) : capped;
  if (scheme) {
    // user:password@ first: a password may hold / ? or #
    const at = rest.indexOf("@");
    if (at !== -1 && isUserinfo(rest.slice(0, at))) rest = rest.slice(at + 1);
  }
  const cut = rest.search(/[?#]/);
  const bare = cut === -1 ? rest : rest.slice(0, cut);
  if (!scheme) return scrubPath(bare);
  const slash = bare.indexOf("/");
  return scheme[0] + (slash === -1 ? bare : bare.slice(0, slash) + scrubPath(bare.slice(slash)));
}

// In text: a scheme not starting inside a word (group 1, the character before it, as in URL_IN_TEXT), then at most
// 256 characters up to an "@" on the same line: each "://" costs at most 256 steps, whatever the text.
const SCHEME_IN_TEXT = /(^|[^a-z0-9+.-])[a-z][a-z0-9+.-]{0,31}:\/\//gi;
const UNTIL_AT = /[^@\n\r\t\f\v]{0,256}@/y;

/**
 * Text with the user:password@ of every URL in it removed, before the URL pass (which ends a URL at ; , ( ) ' or a
 * space, characters a password may hold).
 */
function dropUserinfoInText(text: string): string {
  let out = "";
  let pos = 0;
  SCHEME_IN_TEXT.lastIndex = 0;
  for (let scheme = SCHEME_IN_TEXT.exec(text); scheme; scheme = SCHEME_IN_TEXT.exec(text)) {
    const end = scheme.index + scheme[0].length;
    if (scheme.index + scheme[1].length < pos) continue;
    UNTIL_AT.lastIndex = end;
    const untilAt = UNTIL_AT.exec(text);
    if (untilAt && isUserinfo(untilAt[0].slice(0, -1))) {
      out += text.slice(pos, end);
      pos = end + untilAt[0].length;
    }
  }
  return out + text.slice(pos);
}

// A URL inside free text (an error message, a breadcrumb message): absolute ("https://host/p?x") or a path
// ("/api/x?y"), up to the next space, quote or bracket. The scheme is bounded and may not start inside a word
// (group 1, the character before it: a capture rather than a lookbehind, for older Safari), so a failed match
// costs at most 32 steps: no quadratic backtracking on hostile text.
export const URL_IN_TEXT =
  /(^|[^a-z0-9+.-])([a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'`<>()[\]{},;]+)|\/[^\s"'`<>()[\]{},;]+/gi;
const EMAIL = /(^|[^A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Phone-like numbers (PR 178 follow-up): nine or more digits, optionally after "+", separated by single spaces,
// hyphens or dots, or a parenthesised leading group of 2-4 digits and at least seven more: Egyptian mobile and
// landline numbers in any common spelling (01012345678, +20 101 234 5678, 010-1234-5678, 010.1234.5678,
// (010) 1234 5678). Kept (phone): a date (2026-12-09 has eight digits) or a date and hour (2026-12-09 10:30:00),
// an IPv4 address (192.168.100.200) and a dotted run that is not phone-shaped (10.0.19045.3803, 3.14159265358).
// Digits are ASCII, Arabic-Indic (U+0660-0669) and Extended Arabic-Indic (U+06F0-06F9) and nothing else, the same
// explicit class as the backend's (JS \d is ASCII only, Python's is all of Unicode). Separators are explicit for the
// same reason. A full UUID, or its last two groups (a UUID cut short: "…a716-446655440000"), is matched first (group
// 1) and kept, so its digit groups are not cut. Every repetition is a digit after an optional separator, two disjoint
// classes, and a failed attempt stops within nine digits or one UUID: no backtracking, linear time.
const DIGIT = "[0-9\\u0660-\\u0669\\u06F0-\\u06F9]";
const SEP = "[ \\t\\n\\v\\f\\r.-]";
const HEX = "[0-9a-fA-F]";
const PHONE = new RegExp(
  `(${HEX}{8}-${HEX}{4}-${HEX}{4}-${HEX}{4}-${HEX}{12}|${HEX}{4}-${HEX}{12}(?!${HEX}))` +
    `|\\+?(?:\\(${DIGIT}{2,4}\\)${SEP}?${DIGIT}(?:${SEP}?${DIGIT}){6,}|${DIGIT}(?:${SEP}?${DIGIT}){8,})`,
  "g",
);
const IPV4 = new RegExp(`^${DIGIT}{1,3}(?:\\.${DIGIT}{1,3}){3}$`);
const DOTTED = new RegExp(`^${DIGIT}+(?:\\.${DIGIT}+)+$`);
const DOTTED_PHONE = new RegExp(`^\\+?${DIGIT}{1,4}(?:\\.${DIGIT}{2,4}){2,3}$`);
const DATE_HOUR = new RegExp(`^${DIGIT}{4}-${DIGIT}{2}-${DIGIT}{2} ${DIGIT}{2}$`);

function phone(run: string, uuid: string | undefined): string {
  const kept =
    uuid !== undefined || IPV4.test(run) || DATE_HOUR.test(run) || (DOTTED.test(run) && !DOTTED_PHONE.test(run));
  return kept ? run : REDACTED;
}

/**
 * Free text, at most MAX_TEXT characters, without the user:password@ of any URL in it, with every URL scrubbed
 * (scrubUrl) and every e-mail address and phone-like number replaced by [redacted]. The rest of the text is kept
 * as written.
 */
export function scrubText(text: string): string {
  const cut = text.length > MAX_TEXT;
  const out = dropUserinfoInText(text.slice(0, MAX_TEXT))
    .replace(URL_IN_TEXT, (match: string, before: string | undefined, url: string | undefined) =>
      url === undefined ? scrubUrl(match) : before + scrubUrl(url),
    )
    .replace(EMAIL, `$1${REDACTED}`)
    .replace(PHONE, phone);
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
 * - console: errors only; their arguments (data) are dropped, the message goes through scrubText (URLs scrubbed,
 *   e-mail addresses and phone-like numbers redacted; the rest of the text is kept as written);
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
