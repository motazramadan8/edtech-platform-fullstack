import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioPlayer, type StudioControl } from "./StudioPlayer";

afterEach(cleanup);

describe("studio preview of a VStream lecture", () => {
  it("frames the ticket's address, follows the player and drives it", async () => {
    const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1?token=x" });
    const onTime = vi.fn();
    let control: StudioControl | undefined;
    render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={onTime} onControl={(c) => { control = c; }} />);
    const frame = await waitFor(() => { const f = document.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    expect(frame.src).toBe("https://player.example.test/player/v1?token=x&controls=0");

    const data = { source: "vstream-player", version: 1, event: "play", currentTime: 5, duration: 60 };
    const post = (origin: string) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, origin, source: frame.contentWindow })); });
    post("https://other.example.test");   // another origin is ignored
    expect(onTime).not.toHaveBeenCalled();
    post("https://player.example.test");
    expect(onTime).toHaveBeenLastCalledWith({ current: 5, duration: 60, playing: true });

    const sent = vi.spyOn(frame.contentWindow!, "postMessage");
    act(() => control!.seek(20));
    expect(sent).toHaveBeenCalledWith({ source: "vstream-host", command: "seek", time: 20 }, "https://player.example.test");
  });

  it("counts a player as running only once it speaks, not on the frame's load", async () => {
    vi.useFakeTimers();
    try {
      const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1" });
      render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      act(() => { document.querySelector("iframe")!.dispatchEvent(new Event("load")); });
      await act(() => vi.advanceTimersByTimeAsync(19_000));
      expect(screen.queryByRole("alert")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(screen.getByRole("alert")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("renews the address in place, from the same second, and the watchdog stays quiet once the player speaks", async () => {
    vi.useFakeTimers();
    try {
      const ticket = vi.fn().mockImplementation(async () => ({ status: "READY", embed_url: "https://player.example.test/player/v1",
        token_expires_at: new Date(Date.now() + 600_000).toISOString() }));
      render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      const frame = document.querySelector("iframe")!;
      const say = (event: string, currentTime: number) => act(() => {
        window.dispatchEvent(new MessageEvent("message", { origin: "https://player.example.test", source: frame.contentWindow,
          data: { source: "vstream-player", version: 1, event, currentTime, duration: 900 } }));
      });
      say("timeupdate", 42.7);
      await act(() => vi.advanceTimersByTimeAsync(480_000));
      expect(ticket).toHaveBeenCalledTimes(2);
      expect(document.querySelector("iframe")).toBe(frame);
      expect(frame.src).toContain("t=42");
      say("ready", 42);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("says so when no address comes", async () => {
    render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={vi.fn().mockRejectedValue(new Error("503"))} onTime={() => {}} onControl={() => {}} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
