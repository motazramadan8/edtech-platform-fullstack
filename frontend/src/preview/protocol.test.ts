import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPreviewHandler, MAX_ASSET_BYTES, type PreviewRender } from "./protocol";

const brand = JSON.parse(readFileSync(
  resolve(process.cwd(), "../scripts/tests/brand/example/brand.json"), "utf8",
));
const request = { type: "khatwa.preview.render", v: 1, seq: 1, brand, assets: {}, theme: "light", page: "student" };
const size = (seq: number, height: number) => ({ type: "khatwa.preview.size", v: 1, seq, height });

function setup() {
  const parent = window;
  let current: PreviewRender | undefined;
  let height = 480;
  const post = vi.fn();
  const handler = createPreviewHandler({
    parent, post, measure: () => height,
    render: (next) => { current = next; },
  });
  const send = (patch = {}, source: MessageEventSource | null = parent) =>
    handler.receive({ source, data: { ...request, ...patch } });
  return { handler, post, send, current: () => current, resize: (next: number) => { height = next; handler.resized(); } };
}

describe("preview messages", () => {
  it("announces supported pages and ignores foreign sources, unknown types, versions and fractional sequences", () => {
    const { handler, post, send, current } = setup();
    handler.ready();
    send({}, null);
    send({ v: 2 });
    send({ type: "unknown" });
    send({ seq: 1.5 });
    expect(current()).toBeUndefined();
    expect(post.mock.calls).toEqual([[{ type: "khatwa.preview.ready", v: 1, pages: ["landing", "student", "staff"] }]]);
  });

  it("acknowledges a render, retains it after an error, and drops older sequences including after an error", () => {
    const { post, send, current } = setup();
    send({ seq: 4 });
    const good = current();
    send({ seq: 6, brand: { ...brand, colors: { ...brand.colors, primary: "red" } } });
    send({ seq: 5, page: "staff" });
    expect(current()).toBe(good);
    expect(post.mock.calls.map(([message]) => message)).toEqual([
      { type: "khatwa.preview.rendered", v: 1, seq: 4 }, size(4, 480),
      { type: "khatwa.preview.error", v: 1, seq: 6, problems: [
        { path: "colors.primary", message: expect.any(String) },
      ] }, size(6, 480),
    ]);
  });

  it("posts size changes with the latest response sequence and suppresses repeated heights", () => {
    const { post, send, resize } = setup();
    resize(500);
    expect(post).not.toHaveBeenCalled();
    send();
    resize(500);
    resize(520);
    expect(post.mock.calls.map(([message]) => message)).toEqual([
      { type: "khatwa.preview.rendered", v: 1, seq: 1 }, size(1, 500), size(1, 520),
    ]);
  });

  it.each(["png", "jpeg", "webp", "svg+xml"])("accepts base64 %s at the exact decoded size limit", (mime) => {
    const { current, send } = setup();
    const payload = btoa("x".repeat(MAX_ASSET_BYTES));
    send({ assets: { "/iconmark.svg": `data:image/${mime};base64,${payload}` } });
    expect(current()?.assets["/iconmark.svg"]).toBe(`data:image/${mime};base64,${payload}`);
  });

  it.each([
    "https://example.com/logo.png", "data:image/gif;base64,YQ==", "data:image/svg+xml,<svg/>",
    "data:image/png;base64,a===", "data:image/png;base64,", "data:image/png;base64,YQ==\n",
  ])("reports a disallowed asset URL %s", (url) => {
    const { current, send, post } = setup();
    send({ assets: { "/iconmark.svg": url } });
    expect(current()).toBeUndefined();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: "khatwa.preview.error", problems: [{ path: "assets./iconmark.svg", message: expect.any(String) }],
    }));
  });

  it("rejects assets one decoded byte over the limit", () => {
    const { current, send, post } = setup();
    send({ assets: { "/iconmark.svg": `data:image/png;base64,${btoa("x".repeat(MAX_ASSET_BYTES + 1))}` } });
    expect(current()).toBeUndefined();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "khatwa.preview.error" }));
  });
});
