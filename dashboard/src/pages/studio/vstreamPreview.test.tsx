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

    const data = { source: "vstream-player", version: 1, type: "play", currentTime: 5, duration: 60 };
    const post = (origin: string) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, origin, source: frame.contentWindow })); });
    post("https://other.example.test");   // another origin is ignored
    expect(onTime).not.toHaveBeenCalled();
    post("https://player.example.test");
    expect(onTime).toHaveBeenLastCalledWith({ current: 5, duration: 60, playing: true });

    const sent = vi.spyOn(frame.contentWindow!, "postMessage");
    act(() => control!.seek(20));
    expect(sent).toHaveBeenCalledWith({ source: "vstream-host", command: "seek", time: 20 }, "https://player.example.test");
  });

  it("says so when no address comes", async () => {
    render(<StudioPlayer preview={{ kind: "vstream", src: "v1" }} vstreamTicket={vi.fn().mockRejectedValue(new Error("503"))} onTime={() => {}} onControl={() => {}} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
