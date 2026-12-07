import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioPreview } from "@/services/studioApi";
import { StudioPlayer } from "./StudioPlayer";
import { RENEW_AFTER_MS, createPreviewRenewal } from "./previewRenewal";

/* SEC-7: the studio preview's signed URL (one hour) is renewed in the same <video>, at 50 minutes and once on a
   refused media request, keeping position and play state. jsdom has no media pipeline: state is driven by hand. */

const media = HTMLMediaElement.prototype;
Object.defineProperty(media, "load", { configurable: true, value: () => {} });
const play = vi.fn(function (this: HTMLMediaElement) { set(this, { paused: false }); return Promise.resolve(); });
Object.defineProperty(media, "play", { configurable: true, value: play });
Object.defineProperty(media, "pause", { configurable: true, value: function (this: HTMLMediaElement) { set(this, { paused: true }); } });
function set(el: HTMLMediaElement, props: Record<string, number | boolean>) {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(el, k, { configurable: true, writable: true, value: v });
}

const file = (n: number): StudioPreview => ({ kind: "file", src: `https://api.example.test/api/media/f/t${n}/` });
const noop = () => {};

afterEach(() => { cleanup(); vi.useRealTimers(); play.mockClear(); });

describe("createPreviewRenewal", () => {
  it("renews at 50 minutes; a refusal renews once until playback resumes", async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchSrc = vi.fn(async () => `u${++n}`);
    const apply = vi.fn(() => true);
    const r = createPreviewRenewal({ fetchSrc, apply });
    r.start();
    await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS - 1);
    expect(fetchSrc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(apply).toHaveBeenLastCalledWith("u1");
    await expect(r.onFailure()).resolves.toBe(true);
    await expect(r.onFailure()).resolves.toBe(false);
    r.recovered();
    await expect(r.onFailure()).resolves.toBe(true);
    expect(fetchSrc).toHaveBeenCalledTimes(3);
    r.stop();
  });
});

describe("StudioPlayer renewal", () => {
  it("a refused request swaps a fresh URL into the same <video> at the same position; a second failure shows the error", async () => {
    let n = 0;
    const renew = vi.fn(async () => file(++n));
    const onTime = vi.fn();
    const { container, queryByRole } = render(<StudioPlayer preview={file(0)} onTime={onTime} onControl={noop} renew={renew} />);
    const video = container.querySelector("video")!;
    set(video, { currentTime: 3700, paused: false, readyState: 4, duration: 7200 });

    await act(async () => { video.dispatchEvent(new Event("error")); });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(video.getAttribute("src")).toBe(file(1)!.src);
    expect(container.querySelector("video")).toBe(video);
    expect(queryByRole("alert")).toBeNull();

    onTime.mockClear();
    set(video, { currentTime: 0, paused: true, readyState: 1 });
    await act(async () => { video.dispatchEvent(new Event("pause")); video.dispatchEvent(new Event("loadedmetadata")); });
    expect(video.currentTime).toBe(3700);
    expect(onTime).not.toHaveBeenCalledWith(expect.objectContaining({ current: 0 }));
    set(video, { readyState: 4 });
    await act(async () => { video.dispatchEvent(new Event("canplay")); });
    expect(play).toHaveBeenCalledTimes(1);
    expect(onTime).toHaveBeenLastCalledWith({ current: 3700, duration: 7200, playing: true });

    // the renewed source fails before it played: the usual error, no second request
    await act(async () => { video.dispatchEvent(new Event("error")); });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(queryByRole("alert")).not.toBeNull();
  });

  it("renews on the 50-minute timer", async () => {
    vi.useFakeTimers();
    const renew = vi.fn(async () => file(1));
    const { container } = render(<StudioPlayer preview={file(0)} onTime={noop} onControl={noop} renew={renew} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS); });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(container.querySelector("video")!.getAttribute("src")).toBe(file(1)!.src);
  });

  it("without renew (or for an external URL) an error shows at once, as before", async () => {
    const a = render(<StudioPlayer preview={file(0)} onTime={noop} onControl={noop} />);
    await act(async () => { a.container.querySelector("video")!.dispatchEvent(new Event("error")); });
    expect(a.queryByRole("alert")).not.toBeNull();
    cleanup();
    const renew = vi.fn(async () => file(1));
    const b = render(<StudioPlayer preview={{ kind: "url", src: "https://videos.example.test/a.mp4" }} onTime={noop} onControl={noop} renew={renew} />);
    await act(async () => { b.container.querySelector("video")!.dispatchEvent(new Event("error")); });
    expect(renew).not.toHaveBeenCalled();
    expect(b.queryByRole("alert")).not.toBeNull();
  });
});
