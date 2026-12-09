/**
 * Privacy rules for browser error reports (docs/ERROR_MONITORING.md): the browser twin of the backend's
 * `scrub()` in backend/core/error_tracking.py. Pure functions, no SDK import, so they are unit-tested on their own.
 *
 * An event keeps: the error (type, message, stack with script paths), the page path, and a short trail of
 * breadcrumbs. It never keeps: a user, a query string or fragment (tokens, signed links, search terms live
 * there), request headers, cookies or bodies, input values, or console output other than errors.
 *
 * The same file lives in frontend/ and dashboard/ (src/lib/errorReporting/scrub.ts): change both together.
 */
import type { Breadcrumb, ErrorEvent } from "@sentry/browser";

/** The URL without its query string and fragment. */
export function scrubUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

// A URL inside free text (an error message, a breadcrumb message): absolute ("https://host/p?x") or a path
// ("/api/x?y"), up to its query string or fragment, which is then dropped up to the next space or quote.
const URL_IN_TEXT =
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#"'`<>]+(?:\/[^\s?#"'`<>]*)?|\/[^\s?#"'`<>]*)[?#][^\s"'`<>]*/gi;

/** Free text with the query string and fragment cut from every URL in it. */
export function scrubText(text: string): string {
  return text.replace(URL_IN_TEXT, "$1");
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
 * - console: errors only; their arguments (data) are dropped, the message is scrubbed;
 * - ui.input (typing) is dropped; any other ui.* (a click) keeps only the element's selector, and is dropped if
 *   the selector carries a value;
 * - fetch / xhr: method, URL (no query) and status code only: no bodies, body sizes or headers;
 * - navigation: from / to without query or fragment;
 * - every other breadcrumb keeps no data.
 */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  const category = crumb.category ?? "";
  if (category === "console" && crumb.level !== "error") return null;
  if (category === "ui.input") return null;
  if (category.startsWith("ui.") && /\bvalue\s*=/i.test(crumb.message ?? "")) return null;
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

/**
 * beforeSend. `pageUrl` is the page the error happened on (window.location.href): the event's request keeps only
 * its URL without query or fragment (no headers, cookies, query string or body); the user block is removed.
 */
export function scrubEvent(event: ErrorEvent, pageUrl?: string): ErrorEvent {
  delete event.user;
  if (pageUrl) event.request = { url: scrubUrl(pageUrl) };
  else delete event.request;
  if (typeof event.message === "string") event.message = scrubText(event.message);
  if (typeof event.transaction === "string") event.transaction = scrubUrl(event.transaction);
  const stacks = [
    ...(event.exception?.values ?? []).map((ex) => {
      if (typeof ex.value === "string") ex.value = scrubText(ex.value);
      return ex.stacktrace;
    }),
    ...(event.threads?.values ?? []).map((thread) => thread.stacktrace),
  ];
  for (const stack of stacks) {
    for (const frame of stack?.frames ?? []) {
      if (typeof frame.abs_path === "string") frame.abs_path = scrubUrl(frame.abs_path);
      if (typeof frame.filename === "string") frame.filename = scrubUrl(frame.filename);
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b): b is Breadcrumb => b !== null);
  }
  return event;
}
