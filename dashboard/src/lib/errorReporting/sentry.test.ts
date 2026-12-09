import { afterAll, describe, expect, it } from "vitest";
import { close } from "@sentry/browser";
import { start } from "./sentry";

// The real SDK end to end, with an in-memory transport: envelopes are kept here and never sent.
// The DSN is made up (RFC 6761 .invalid).
const sent: string[] = [];
const capture = start({
  dsn: "https://0123456789abcdef0123456789abcdef@errors.example.invalid/1",
  release: "v1.2.3",
  environment: "some-client",
  transport: () => ({
    send: async (envelope) => {
      sent.push(JSON.stringify(envelope));
      return {};
    },
    flush: async () => true,
  }),
});

afterAll(() => close(0));

async function envelopeOf(report: () => void): Promise<string> {
  const before = sent.length;
  report();
  await expect.poll(() => sent.length, { timeout: 2000 }).toBeGreaterThan(before);
  return sent[sent.length - 1];
}

describe("the SDK's real events, after beforeSend", () => {
  it("a rejected plain object (RTK unwrap: {status, data}) leaves no response body", async () => {
    const envelope = await envelopeOf(() =>
      capture({ status: 400, data: { phone: "0100000000", detail: "Bearer secret-value" } }),
    );
    expect(envelope).toContain("v1.2.3");
    for (const leaked of ["0100000000", "Bearer", "secret-value", "__serialized__", '"extra"', '"user"', '"tags"']) {
      expect(envelope).not.toContain(leaked);
    }
  });

  it("an error mentioning an HLS URL leaves no token", async () => {
    const token = "eyJsZWN0dXJlIjozfQ:1tXyZq:Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z";
    const envelope = await envelopeOf(() =>
      capture(new Error(`keyLoadError https://api.example/api/courses/hls/${token}/key?x=1`), "\n    at Player"),
    );
    expect(envelope).toContain("/api/courses/hls/[redacted]/key");
    expect(envelope).toContain("at Player");
    expect(envelope).not.toContain("1tXyZq");
  });
});
