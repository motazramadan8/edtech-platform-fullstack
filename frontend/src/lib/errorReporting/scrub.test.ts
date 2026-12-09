import { describe, expect, it } from "vitest";
import type { Breadcrumb, ErrorEvent } from "@sentry/browser";
import { scrubBreadcrumb, scrubEvent, scrubText, scrubUrl } from "./scrub";

// Made-up hosts only (RFC 2606 / 6761): nothing here is a real endpoint.
const PAGE = "https://site.example/courses/12/lectures/3?token=abc&utm=x#t=40";

describe("scrubUrl / scrubText: no query string or fragment", () => {
  it("cuts the query and fragment of a URL, absolute or relative", () => {
    expect(scrubUrl(PAGE)).toBe("https://site.example/courses/12/lectures/3");
    expect(scrubUrl("/api/media/1/?sig=s3cr3t")).toBe("/api/media/1/");
    expect(scrubUrl("/cart#step-2")).toBe("/cart");
    expect(scrubUrl("https://site.example/assets/index-abc.js")).toBe("https://site.example/assets/index-abc.js");
  });

  it("cuts them from every URL inside free text", () => {
    expect(scrubText("Failed to load https://media.example/v/1.m3u8?Signature=xyz&Key-Pair-Id=k (403)"))
      .toBe("Failed to load https://media.example/v/1.m3u8 (403)");
    expect(scrubText('GET /api/search/?q=0100000000 failed; see "/x?y=1"')).toBe('GET /api/search/ failed; see "/x"');
    expect(scrubText("https://site.example?phone=0100000000")).toBe("https://site.example");
    expect(scrubText("Cannot read properties of undefined (reading 'id')")).toBe(
      "Cannot read properties of undefined (reading 'id')",
    );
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

  it("drops typing and any DOM breadcrumb that carries a value", () => {
    expect(scrubBreadcrumb({ category: "ui.input", message: "input[name=phone]" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: 'input[value="0100000000"]' })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: "button.submit", data: { extra: "x" } }))
      .toEqual({ category: "ui.click", message: "button.submit" });
  });

  it("fetch / xhr: method, URL without query and status only; no bodies, sizes or headers", () => {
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

  it("navigation: from / to without query or fragment", () => {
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
    message: "see https://site.example/a?b=c",
    transaction: "/orders/5?ref=mail",
    user: { id: "7", email: "someone@site.example", ip_address: "{{auto}}" },
    request: {
      url: PAGE, query_string: "token=abc", cookies: { sessionid: "s" },
      headers: { Referer: PAGE, "User-Agent": "UA" }, data: { password: "x" },
    },
    exception: {
      values: [{
        type: "Error", value: "fetch /api/x?token=abc failed",
        stacktrace: { frames: [{ abs_path: "https://site.example/assets/index-1.js?v=2#L1", filename: "/assets/a.js?x" }] },
      }],
    },
    threads: { values: [{ stacktrace: { frames: [{ abs_path: "https://site.example/w.js?k=1" }] } }] },
    breadcrumbs: [
      { category: "console", level: "log", message: "dropped" },
      { category: "navigation", data: { from: "/a?x=1", to: "/b#y" } },
    ],
  });

  it("drops the user and keeps only the page URL, without query or fragment, as the request", () => {
    const out = scrubEvent(event(), PAGE);
    expect(out.user).toBeUndefined();
    expect(out.request).toEqual({ url: "https://site.example/courses/12/lectures/3" });
    expect(scrubEvent(event()).request).toBeUndefined();
  });

  it("cuts queries and fragments from messages, the transaction and every stack frame", () => {
    const out = scrubEvent(event(), PAGE);
    expect(out.message).toBe("see https://site.example/a");
    expect(out.transaction).toBe("/orders/5");
    expect(out.exception?.values?.[0].value).toBe("fetch /api/x failed");
    expect(out.exception?.values?.[0].stacktrace?.frames).toEqual([
      { abs_path: "https://site.example/assets/index-1.js", filename: "/assets/a.js" },
    ]);
    expect(out.threads?.values?.[0].stacktrace?.frames?.[0].abs_path).toBe("https://site.example/w.js");
  });

  it("scrubs the event's breadcrumbs with the same rules", () => {
    expect(scrubEvent(event(), PAGE).breadcrumbs).toEqual([{ category: "navigation", data: { from: "/a", to: "/b" } }]);
  });

  it("leaves nothing of the removed values anywhere in the event", () => {
    const text = JSON.stringify(scrubEvent(event(), PAGE));
    for (const secret of ["token", "abc", "someone@", "sessionid", "Bearer", "password", "Referer", "utm", "ref=mail"]) {
      expect(text).not.toContain(secret);
    }
  });
});
