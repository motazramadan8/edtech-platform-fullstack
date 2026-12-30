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
    expect(frame.src).toBe("https://player.example.test/player/v1?token=x");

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

  it("shows their controls only: the frame takes clicks and keys, with no shield or bar of ours", async () => {
    const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1" });
    render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />);
    const frame = await waitFor(() => { const f = document.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    expect(frame.style.pointerEvents).toBe("auto");
    expect(frame.hasAttribute("tabindex")).toBe(false);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(frame.parentElement!.parentElement!.children).toHaveLength(1);   // nothing lies over their frame
  });

  it("leaves their full screen when a question appears", async () => {
    const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1" });
    const exit = vi.fn().mockResolvedValue(undefined);
    const props = { preview: { kind: "vstream" as const, src: "v1" }, vstreamTicket: ticket, onTime: () => {}, onControl: () => {} };
    const { rerender } = render(<StudioPlayer {...props} />);
    const frame = await waitFor(() => { const f = document.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => frame });
    try {
      expect(exit).not.toHaveBeenCalled();
      rerender(<StudioPlayer {...props} overlay={<p>question</p>} />);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(screen.getByText("question")).toBeTruthy();
    } finally {
      Reflect.deleteProperty(document, "fullscreenElement");
      Reflect.deleteProperty(document, "exitFullscreen");
    }
  });

  it("keeps our bar for the other sources", () => {
    render(<StudioPlayer preview={{ kind: "url", src: "https://example.test/v.mp4" }} onTime={() => {}} onControl={() => {}} />);
    expect(screen.getByRole("slider")).toBeTruthy();
    expect(screen.getByRole("button")).toBeTruthy();
    cleanup();
  });

  it("carries the brand colour, and a new theme never interrupts a playing preview", async () => {
    vi.useFakeTimers();
    const tokens: Record<string, string> = { "--brand-primary": "#aa0000", "--ui-primary-ink": "#194e6b" };
    const real = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const css = real(el, pseudo);
      css.getPropertyValue = (name: string) => (el.closest("[data-stage]") ? "#cccccc" : tokens[name] ?? "");   // jsdom hands no custom property down
      return css;
    });
    try {
      const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1?token=a" });
      render(
        <div className="staff-v2" data-staff-theme="light" data-testid="scope">
          {/* the always-dark video stage: its pale colour is not the page's */}
          <div className="staff-v2" data-staff-theme="dark" data-stage>
            <StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />
          </div>
        </div>,
      );
      await act(() => vi.advanceTimersByTimeAsync(0));
      const frame = document.querySelector("iframe")!;
      expect(frame.src).toBe("https://player.example.test/player/v1?token=a&color=30607a");
      const say = (event: string, currentTime: number) => act(async () => {
        window.dispatchEvent(new MessageEvent("message", { origin: "https://player.example.test", source: frame.contentWindow,
          data: { source: "vstream-player", version: 1, event, currentTime, duration: 900 } }));
        await vi.advanceTimersByTimeAsync(0);
      });
      const theme = (name: string, colour: string) => act(async () => {
        tokens["--ui-primary-ink"] = colour;
        screen.getByTestId("scope").setAttribute("data-staff-theme", name);
        await vi.advanceTimersByTimeAsync(0);
      });
      await say("play", 5);
      await theme("dark", "#6a8c9f");
      expect(ticket).toHaveBeenCalledTimes(1);
      await say("pause", 9);
      expect(frame.src).toBe("https://player.example.test/player/v1?token=a&color=6a8c9f&t=9");
      await say("ready", 0);   // not yet moved to t: the preview still stands at 9
      // paused: at once; a value that is not plain #rrggbb is never sent
      await theme("light", "rgb(1, 2, 3)");
      expect(frame.src).toBe("https://player.example.test/player/v1?token=a&t=9");
    } finally {
      styles.mockRestore();
      vi.useRealTimers();
    }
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

  it("renews the address without touching the player, takes it away when the access ended, and the watchdog stays quiet once the player speaks", async () => {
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
      expect(frame.src).toBe("https://player.example.test/player/v1");   // a new load would stop the picture
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.queryByRole("alert")).toBeNull();
      ticket.mockRejectedValue({ status: 403, data: {} });
      await act(() => vi.advanceTimersByTimeAsync(480_000));
      expect(document.querySelector("iframe")).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("asks again when no address comes, as long as it was told, then says so; a refusal is said at once", async () => {
    vi.useFakeTimers();
    try {
      const show = (ticket: () => Promise<never>) => render(
        <StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />);
      const busy = vi.fn().mockRejectedValueOnce({ status: 503, data: { retry_after: 7 } }).mockRejectedValue({ status: 503, data: {} });
      show(busy);
      await act(() => vi.advanceTimersByTimeAsync(6_900));
      expect(busy).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(busy).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(6_000));
      expect(busy).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("alert")).toBeTruthy();
      cleanup();
      const refused = vi.fn().mockRejectedValue({ status: 404, data: {} });
      show(refused);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(refused).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("renews by the seconds it was told, whatever the device's clock says", async () => {
    vi.useFakeTimers();
    try {
      const ticket = vi.fn().mockResolvedValue({ status: "READY", embed_url: "https://player.example.test/player/v1",
        token_expires_at: new Date(Date.now() - 3_600_000).toISOString(), expires_in: 600 });
      render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={ticket} onTime={() => {}} onControl={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      const frame = document.querySelector("iframe")!;
      act(() => { window.dispatchEvent(new MessageEvent("message", { origin: "https://player.example.test", source: frame.contentWindow,
        data: { source: "vstream-player", version: 1, event: "timeupdate", currentTime: 4, duration: 900 } })); });
      await act(() => vi.advanceTimersByTimeAsync(479_000));
      expect(ticket).toHaveBeenCalledTimes(1);
      ticket.mockRejectedValue({ status: 404, data: {} });
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(ticket).toHaveBeenCalledTimes(2);
      expect(document.querySelector("iframe")).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});
