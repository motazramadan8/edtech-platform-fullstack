import { describe, expect, it } from "vitest";
import { uploadTarget } from "./uploadTarget";

/* PR #41 review NOTE 6: the staff JWT goes only to the API's own origin, enforced here (not by convention). */
const API = "https://api.school.test";
const ticket = (mode: string, url: string) => ({ mode, method: "POST", url, field: "video_file" }) as const;

describe("uploadTarget", () => {
  it("sends the token to a proxy ticket on the API origin (path or absolute URL)", () => {
    expect(uploadTarget(ticket("proxy", "/api/dashboard/studio/lectures/4/upload/file/"), API))
      .toEqual({ url: "https://api.school.test/api/dashboard/studio/lectures/4/upload/file/", withToken: true });
    expect(uploadTarget(ticket("proxy", "https://api.school.test/api/x/"), API))
      .toEqual({ url: "https://api.school.test/api/x/", withToken: true });
  });

  it("refuses a proxy ticket that points at any other origin", () => {
    for (const url of [
      "https://evil.test/api/x/",
      "http://api.school.test/api/x/",          // other scheme
      "https://api.school.test:8443/api/x/",    // other port
      "https://api.school.test.evil.test/api/x/",
      "//evil.test/api/x/",                     // protocol-relative
      "javascript:alert(1)",
    ]) {
      expect(() => uploadTarget(ticket("proxy", url), API), url).toThrow(/origin/);
    }
  });

  it("never sends the token with any other ticket mode, even to the API origin", () => {
    expect(uploadTarget(ticket("direct", "https://bucket.r2.test/presigned?sig=1"), API))
      .toEqual({ url: "https://bucket.r2.test/presigned?sig=1", withToken: false });
    expect(uploadTarget(ticket("direct", "/api/x/"), API).withToken).toBe(false);
  });

  it("resolves a path against the API base even when it has a path of its own", () => {
    expect(uploadTarget(ticket("proxy", "/api/x/"), "https://school.test/backend").url).toBe("https://school.test/api/x/");
  });
});
