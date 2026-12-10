import { describe, expect, it } from "vitest";
import type { Breadcrumb, ErrorEvent } from "@sentry/browser";
import {
  MAX_TEXT, REDACTED, URL_IN_TEXT, looksLikeToken, scrubBreadcrumb, scrubEvent, scrubText, scrubUrl,
} from "./scrub";

// Made-up hosts and tokens only (RFC 2606 / 6761): nothing here is a real endpoint or credential.
const PAGE = "https://site.example/courses/12/lectures/3?token=abc&utm=x#t=40";
const HLS_TOKEN = "eyJsZWN0dXJlIjozfQ:1tXyZq:Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z";
const FILE_TOKEN = "c2lnbmVkLWZpbGUtNDI:1tXyZq:Zz9yYx8wVv7uTt6sSr5qQp4oOn3mMl2k";
const OPAQUE = "q7Hk2LmN9pQrS4tUvW8xYz1aBcDeFgH";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlX2hlcmU";
const API = "https://api.example";

describe("scrubUrl / scrubText: no query string, fragment or token", () => {
  it("cuts the query and fragment of a URL, absolute or relative", () => {
    expect(scrubUrl(PAGE)).toBe("https://site.example/courses/12/lectures/3");
    expect(scrubUrl("/cart#step-2")).toBe("/cart");
    expect(scrubUrl("https://site.example/assets/index-TNsPe57w.js")).toBe("https://site.example/assets/index-TNsPe57w.js");
    expect(scrubUrl("http://127.0.0.1:8000/api/courses/12/")).toBe("http://127.0.0.1:8000/api/courses/12/");
  });

  it("redacts the HLS token of every HLS route (master, variant, key)", () => {
    for (const tail of ["master.m3u8", "720.m3u8", "key"]) {
      expect(scrubUrl(`${API}/api/courses/hls/${HLS_TOKEN}/${tail}`)).toBe(`${API}/api/courses/hls/${REDACTED}/${tail}`);
      expect(scrubUrl(`/api/courses/hls/short/${tail}`)).toBe(`/api/courses/hls/${REDACTED}/${tail}`);
    }
  });

  it("redacts the signed-file token (/api/media/f/<token>/)", () => {
    expect(scrubUrl(`${API}/api/media/f/${FILE_TOKEN}/`)).toBe(`${API}/api/media/f/${REDACTED}/`);
    expect(scrubUrl("/api/media/f/x/")).toBe(`/api/media/f/${REDACTED}/`);
  });

  it("redacts any path segment that looks like a token", () => {
    expect(scrubUrl(`/somewhere/${OPAQUE}/file`)).toBe(`/somewhere/${REDACTED}/file`);
    expect(scrubUrl(`/a/${JWT}`)).toBe(`/a/${REDACTED}`);
    expect(scrubUrl("/a/value:1tXyZq:sig")).toBe(`/a/${REDACTED}`);
    expect(scrubUrl("/a/value%3A1tXyZq%3Asig/")).toBe(`/a/${REDACTED}/`);
    expect(scrubUrl(`blob:https://site.example/${"0123abcd-".repeat(4)}ef`)).toBe(`blob:https://site.example/${REDACTED}`);
    for (const plain of ["index.min.js", "courses", "12", "master.m3u8", "Fixture-lesson", "index-TNsPe57w.js"]) {
      expect(looksLikeToken(plain)).toBe(false);
    }
  });

  it("scrubs every URL inside free text, and nothing else", () => {
    expect(scrubText("Failed to load https://media.example/v/1.m3u8?Signature=xyz&Key-Pair-Id=k (403)"))
      .toBe("Failed to load https://media.example/v/1.m3u8 (403)");
    expect(scrubText('GET /api/search/?q=0100000000 failed; see "/x?y=1"')).toBe('GET /api/search/ failed; see "/x"');
    expect(scrubText(`keyLoadError: ${API}/api/courses/hls/${HLS_TOKEN}/key (401)`))
      .toBe(`keyLoadError: ${API}/api/courses/hls/${REDACTED}/key (401)`);
    expect(scrubText(`fetch /api/media/f/${FILE_TOKEN}/ failed`)).toBe(`fetch /api/media/f/${REDACTED}/ failed`);
    expect(scrubText("Cannot read properties of undefined (reading 'id')")).toBe(
      "Cannot read properties of undefined (reading 'id')",
    );
  });
});

describe("scrubText: personal data and hostile input", () => {
  it("redacts phone-like numbers and e-mail addresses, not dates or short ids", () => {
    for (const [text, want] of [
      ["Key (phone_number)=(01012345678) already exists.", `Key (phone_number)=(${REDACTED}) already exists.`],
      ["call +20 101 234 5678 now", `call ${REDACTED} now`],
      ["call 010-1234-5678", `call ${REDACTED}`],
      ["owner someone.name+x@site.example wrote", `owner ${REDACTED} wrote`],
      ["expires 2026-12-09, id 12345", "expires 2026-12-09, id 12345"],
    ]) {
      expect(scrubText(text)).toBe(want);
    }
  });

  it("drops user:password@ from URLs (PR 178 follow-up)", () => {
    expect(scrubUrl("https://u:pw@site.example/a/b?x=1")).toBe("https://site.example/a/b");
    expect(scrubUrl("https://u@site.example")).toBe("https://site.example");
    expect(scrubUrl("https://site.example/a@b/c")).toBe("https://site.example/a@b/c"); // an @ in the path stays
    for (const [text, want] of [
      ["Error 111 connecting to redis://:secret@redis:6379/0.", "Error 111 connecting to redis://redis:6379/0."],
      ["could not connect: postgres://app:secret@db/x failed", "could not connect: postgres://db/x failed"],
      ["GET https://u:pw@site.example/a?b=1", "GET https://site.example/a"],
    ]) {
      expect(scrubText(text)).toBe(want);
    }
    // Passwords holding characters that end a URL in text (; , ( ) ' space) or start a path, query or fragment.
    for (const password of ["S3cr;t", "pa,ss", "pa(ss)", "it's", "pa ss", "pa#ss", "pa?ss", "Ab3/xY+9=="]) {
      expect(scrubText(`Error: connect postgres://app:${password}@db:5432/app refused`))
        .toBe("Error: connect postgres://db:5432/app refused");
      expect(scrubUrl(`postgres://app:${password}@db:5432/app?x=1`)).toBe("postgres://db:5432/app");
    }
    expect(scrubUrl("redis://:Ab3/xY+9==@redis:6379/0")).toBe("redis://redis:6379/0");
    expect(scrubUrl("https://u:pa#ss@site.example/a")).toBe("https://site.example/a");
    // An "@" after the host stays: in a path, a query, or later text.
    expect(scrubUrl("http://127.0.0.1/u/@me?m=a@b.example")).toBe("http://127.0.0.1/u/@me");
    expect(scrubText("see https://site.example/x?m=a@b.example and mail bob@x.example"))
      .toBe(`see https://site.example/x and mail ${REDACTED}`);
    expect(scrubText("redis://redis:6379 down, page ops@x.example")).toBe(`redis://redis:6379 down, page ${REDACTED}`);
  });

  it("drops the userinfo residuals left after PR 188", () => {
    // A password starting with / or a space, or all digits before / or a space: "app:" is no host and port.
    for (const [url, want] of [
      ["postgres://app:/abc@db/app", "postgres://db/app"],
      ["postgres://app: abc@db/app", "postgres://db/app"],
      ["postgres://u:1234/5@h/x", "postgres://h/x"],
      ["redis://:1234 5678@r", "redis://r"],
      ["redis://:123/abc@redis:6379", "redis://redis:6379"],
      ["postgres://u:123456@db/x", "postgres://db/x"], // six digits are no port
      // An unencoded "@" in a password: the last "@" before the first / ? # or space ends it.
      ["https://u:p@ss@host.example/a", "https://host.example/a"],
      ["https://u:p@s@s@host.example/a@b", "https://host.example/a@b"],
    ]) {
      expect(scrubUrl(url)).toBe(want);
      expect(scrubText(`connect ${url} failed`)).toBe(`connect ${want} failed`);
    }
    // Kept: an "@" in the path or query of a URL without a port, a port followed by a space.
    for (const url of ["https://site.example/users/@me", "https://site.example/x", "file:///x@y"]) {
      expect(scrubUrl(`${url}?mail=a@b`)).toBe(url);
      expect(scrubText(`GET ${url} failed`)).toBe(`GET ${url} failed`);
    }
    expect(scrubText("GET https://localhost:8000 failed for bob@x.example"))
      .toBe(`GET https://localhost:8000 failed for ${REDACTED}`);
    expect(scrubText("GET https://localhost:8000/x failed for bob@x.example"))
      .toBe(`GET https://localhost:8000/x failed for ${REDACTED}`);
    // The documented cost: an "@" in the path or query of a URL with a port reads as the end of a password.
    for (const url of ["https://localhost:8000/x@y", "https://[::1]:80/x@y", "https://site.example:8443/?mail=a@y"]) {
      expect(scrubUrl(url)).toBe("https://y");
    }
    // In text, ") " and ", " end the userinfo window: a later e-mail does not swallow the host.
    for (const [text, want] of [
      ["GET https://x.example) failed for a@b.example", `GET https://x.example) failed for ${REDACTED}`],
      ["GET https://x.example/a, failed for a@b.example", `GET https://x.example/a, failed for ${REDACTED}`],
      ["(postgres://u:pa)ss@db/x)", "(postgres://db/x)"], // ")" not followed by a space is a password's
      ["postgres://u:pa,ss@db/x", "postgres://db/x"],
    ]) {
      expect(scrubText(text)).toBe(want);
    }
  });

  it("redacts more phone spellings and Arabic-Indic digits, keeps UUIDs (PR 178 follow-up)", () => {
    for (const [text, want] of [
      ["call 010.1234.5678 now", `call ${REDACTED} now`],
      ["call (010) 1234 5678 now", `call ${REDACTED} now`],
      ["call (02)23456789", `call ${REDACTED}`],
      ["+20 (10) 1234 5678", `+20 ${REDACTED}`],
      ["رقم ٠١٠١٢٣٤٥٦٧٨ موجود", `رقم ${REDACTED} موجود`], // Arabic-Indic
      ["رقم ۰۱۰۱۲۳۴۵۶۷۸ موجود", `رقم ${REDACTED} موجود`], // Extended Arabic-Indic
      ["رقم ٠١٠-١٢٣٤-٥٦٧٨", `رقم ${REDACTED}`],
      ["expires 2026.12.09, id 12345", "expires 2026.12.09, id 12345"],
      ["expires ٢٠٢٦-١٢-٠٩", "expires ٢٠٢٦-١٢-٠٩"],
      ["(see 12) page", "(see 12) page"],
      ["lecture 550e8400-e29b-41d4-a716-446655440000 missing", "lecture 550e8400-e29b-41d4-a716-446655440000 missing"],
      ["id 12345678-1234-4234-8234-123456789012", "id 12345678-1234-4234-8234-123456789012"],
      ["cut ...a716-446655440000", "cut ...a716-446655440000"],
      ["phone-01012345678", `phone-${REDACTED}`],
      ["host 192.168.100.200 down", "host 192.168.100.200 down"], // IPv4
      ["build 10.0.19045.3803, pi 3.14159265358", "build 10.0.19045.3803, pi 3.14159265358"], // not phone-shaped
      ["at 2026-12-09 10:30:00", "at 2026-12-09 10:30:00"], // a date and hour
      ["at 2026-12-09 01012345678", `at ${REDACTED}`],
      // PR 188 follow-up: Egyptian-shaped runs that read as IPv4 or a dotted number.
      ["call 010.12345678 now", `call ${REDACTED} now`],
      ["call 010.123.456.78 now", `call ${REDACTED} now`],
      ["call +20.10.1234.5678", `call ${REDACTED}`],
      ["call ٠١٠.١٢٣.٤٥٦.٧٨", `call ${REDACTED}`],
      ["host 10.123.456.78, 192.168.100.200", "host 10.123.456.78, 192.168.100.200"], // no leading 0
      ["ratio 0.1234567890", "ratio 0.1234567890"],
      ["host 010.1.2.3", "host 010.1.2.3"], // seven digits
    ]) {
      expect(scrubText(text)).toBe(want);
    }
    // Only ASCII, Arabic-Indic and Extended Arabic-Indic digits count, as on the backend.
    const devanagari = "\u0966\u0967\u0966\u0967\u0968\u0969\u096a\u096b\u096c\u096d\u096e";
    expect(scrubText(devanagari)).toBe(devanagari);
  });

  it("caps text at MAX_TEXT and stays linear on 100 KB of hostile text", () => {
    const hostile = "a.".repeat(50_000); // made the unbounded scheme pattern backtrack quadratically
    const started = performance.now();
    const out = scrubText(hostile);
    hostile.replace(URL_IN_TEXT, ""); // the pattern itself, uncapped
    expect(performance.now() - started).toBeLessThan(500);
    expect(out).toHaveLength(MAX_TEXT + " [truncated]".length);
    expect(out.endsWith(" [truncated]")).toBe(true);
  });

  it("stays linear on 100 KB of hostile phone-like text", () => {
    for (const hostile of [
      "1.".repeat(50_000), "(010".repeat(25_000), "12345678x".repeat(11_112), "a716-".repeat(20_000),
      "٠-".repeat(50_000), "(01) 234567x".repeat(8_334), "550e8400-e29b-41d4-a716-44665544000x".repeat(2_778),
      "192.168.100.200.".repeat(6_250), "a://".repeat(25_000), "a://b;c ".repeat(12_500),
      `p://${"x".repeat(100_000)}@`, `p://u:${"x;".repeat(50_000)}`,
      // PR 188 follow-up: the ") " / ", " window, the last-"@" scan, the Egyptian check.
      `p://u:${") ".repeat(50_000)}@`, `p://u:${"),".repeat(50_000)}@`, `p://:1@${"@".repeat(100_000)}`,
      `p://:1@${"a@".repeat(50_000)}`, "p://:1/".repeat(14_286), `p://h:1/${"a".repeat(100_000)}@`,
      "010.".repeat(25_000), "+20.1".repeat(20_000), "0".repeat(100_000),
    ]) {
      const started = performance.now();
      scrubText(hostile);
      scrubUrl(hostile);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });

  it("keeps the character before an absolute URL", () => {
    expect(scrubText("(see:https://site.example/a?b=1)")).toBe("(see:https://site.example/a)");
    expect(scrubText("https://site.example/a?b=1 and x://y/z?q")).toBe("https://site.example/a and x://y/z");
  });
});

describe("scrubBreadcrumb", () => {
  it("keeps console errors only, without their arguments", () => {
    for (const level of ["log", "info", "warning", "debug"] as const) {
      expect(scrubBreadcrumb({ category: "console", level, message: "x" })).toBeNull();
    }
    const kept = scrubBreadcrumb({
      category: "console", level: "error", message: "boom at /api/x?token=t",
      data: { arguments: [{ phone: "0100000000" }] },
    });
    expect(kept).toEqual({ category: "console", level: "error", message: "boom at /api/x" });
  });

  it("drops every DOM breadcrumb", () => {
    expect(scrubBreadcrumb({ category: "ui.input", message: "input[name=phone]" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: 'button[aria-label="Fixture Student"]' })).toBeNull();
  });

  it("fetch / xhr: method, scrubbed URL and status only; no bodies, sizes or headers", () => {
    for (const category of ["fetch", "xhr"]) {
      const crumb: Breadcrumb = {
        category, type: "http",
        data: {
          method: "POST", url: "https://api.example/api/auth/login/?next=/cart", status_code: 400,
          request_body_size: 52, response_body_size: 80, request_headers: { authorization: "Bearer t" },
          body: '{"password":"x"}',
        },
      };
      expect(scrubBreadcrumb(crumb)?.data).toEqual({
        method: "POST", url: "https://api.example/api/auth/login/", status_code: 400,
      });
    }
  });

  it("hls.js requests carry no playback or file token", () => {
    const urls = [
      `${API}/api/courses/hls/${HLS_TOKEN}/master.m3u8`, `${API}/api/courses/hls/${HLS_TOKEN}/1080.m3u8`,
      `${API}/api/courses/hls/${HLS_TOKEN}/key`, `${API}/api/media/f/${FILE_TOKEN}/`,
    ];
    for (const category of ["xhr", "fetch"]) {
      for (const url of urls) {
        const out = scrubBreadcrumb({ category, data: { method: "GET", url, status_code: 200 } });
        expect(JSON.stringify(out)).not.toMatch(/1tXyZq|eyJsZWN0|c2lnbmVk/);
        expect(out?.data?.url).toContain(REDACTED);
      }
    }
  });

  it("navigation: from / to scrubbed", () => {
    expect(scrubBreadcrumb({ category: "navigation", data: { from: "/login?next=/x", to: PAGE } })?.data)
      .toEqual({ from: "/login", to: "https://site.example/courses/12/lectures/3" });
  });

  it("any other breadcrumb keeps no data", () => {
    expect(scrubBreadcrumb({ category: "custom", message: "m", data: { secret: 1 } })).toEqual({
      category: "custom", message: "m",
    });
  });
});

describe("scrubEvent", () => {
  const event = (): ErrorEvent => ({
    type: undefined,
    event_id: "e1", level: "error", platform: "javascript", release: "v1.2.3", environment: "some-client",
    message: "see https://site.example/a?b=c",
    transaction: "/orders/5?ref=mail",
    user: { id: "7", email: "someone@site.example", ip_address: "{{auto}}" },
    request: {
      url: PAGE, query_string: "token=abc", cookies: { sessionid: "s" },
      headers: { Referer: PAGE, "User-Agent": "UA" }, data: { password: "x" },
    },
    exception: {
      values: [{
        type: "Error", value: `fetch /api/courses/hls/${HLS_TOKEN}/key?token=abc failed`,
        mechanism: { type: "onunhandledrejection", handled: false, data: { body: "x" } },
        stacktrace: { frames: [{ abs_path: "https://site.example/assets/index-1.js?v=2#L1", filename: "/assets/a.js?x", vars: { p: "x" } }] },
      }],
    },
    threads: { values: [{ stacktrace: { frames: [{ abs_path: "https://site.example/w.js?k=1" }] } }] },
    breadcrumbs: [
      { category: "console", level: "log", message: "dropped" },
      { category: "navigation", data: { from: "/a?x=1", to: "/b#y" } },
    ],
    extra: { __serialized__: { status: 400, data: { phone: "0100000000", detail: "Bearer t" } } },
    tags: { utm: "mail" },
    contexts: { react: { componentStack: "\n    at Section" }, trace: { trace_id: "t", span_id: "s" }, other: { x: 1 } },
    fingerprint: ["f"],
  });

  it("keeps only the allowlisted fields; the request is the scrubbed page URL", () => {
    const out = scrubEvent(event(), PAGE);
    expect(Object.keys(out).sort()).toEqual([
      "breadcrumbs", "contexts", "environment", "event_id", "exception", "level", "message", "platform", "release",
      "request",
    ]);
    expect(out.request).toEqual({ url: "https://site.example/courses/12/lectures/3" });
    expect(out.contexts).toEqual({ react: { componentStack: "\n    at Section" } });
    expect(scrubEvent(event()).request).toBeUndefined();
  });

  it("scrubs messages, every stack frame and the mechanism", () => {
    const out = scrubEvent(event(), PAGE);
    expect(out.message).toBe("see https://site.example/a");
    expect(out.exception?.values?.[0].value).toBe(`fetch /api/courses/hls/${REDACTED}/key failed`);
    expect(out.exception?.values?.[0].stacktrace?.frames).toEqual([
      { abs_path: "https://site.example/assets/index-1.js", filename: "/assets/a.js" },
    ]);
    expect(out.exception?.values?.[0].mechanism).toEqual({ type: "onunhandledrejection", handled: false });
  });

  it("scrubs the event's breadcrumbs with the same rules", () => {
    expect(scrubEvent(event(), PAGE).breadcrumbs).toEqual([{ category: "navigation", data: { from: "/a", to: "/b" } }]);
  });

  it("leaves nothing of the removed values anywhere in the event", () => {
    const text = JSON.stringify(scrubEvent(event(), PAGE));
    for (const secret of [
      "token", "abc", "someone@", "sessionid", "Bearer", "password", "Referer", "utm", "ref=mail", "0100000000",
      "__serialized__", "trace_id", "1tXyZq",
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
