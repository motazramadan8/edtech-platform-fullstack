import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioLecture, VStreamUpload } from "@/services/studioApi";
import { VStreamPanel } from "./VStreamPanel";

const h = vi.hoisted(() => ({
  open: vi.fn(), remove: vi.fn(), reprocess: vi.fn(), tus: vi.fn(),
  status: undefined as unknown, polled: [] as { uuid: string; skip: boolean }[],
}));
const mutation = (fn: (...a: unknown[]) => unknown) => [(...a: unknown[]) => ({ unwrap: async () => fn(...a) }), { isLoading: false }];
vi.mock("@/services/studioApi", async (orig) => ({
  ...(await orig<object>()),
  useOpenVStreamUploadMutation: () => mutation(h.open), useRemoveVStreamVideoMutation: () => mutation(h.remove),
  useReprocessVStreamVideoMutation: () => mutation(h.reprocess),
  useGetVStreamUploadQuery: (uuid: string, o: { skip: boolean }) => { h.polled.push({ uuid, skip: o.skip }); return { currentData: o.skip ? undefined : h.status }; },
}));
vi.mock("./tusUpload", async (orig) => ({ ...(await orig<object>()), tusUpload: h.tus }));
vi.mock("@/components/WriteAction", () => ({ WriteAction: ({ children }: { children: unknown }) => children }));

const up = (uuid: string, status: VStreamUpload["status"], extra = {}): VStreamUpload => ({ uuid, status, progress: 0, failed_reason: "", ...extra });
const lecture = (extra: Partial<StudioLecture> = {}) => ({ id: 4, video_source: "NONE", has_video: false, vstream: null, ...extra }) as StudioLecture;
const pick = () => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.mp4", { type: "video/mp4" })] } });
const button = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  for (const f of [h.open, h.remove, h.reprocess, h.tus]) f.mockReset();
  h.status = undefined; h.polled = [];
  h.open.mockResolvedValue({ video_uuid: "new", tus_upload_url: "https://ingest.test/files/new" });
});
afterEach(cleanup);

describe("VStreamPanel", () => {
  it("uploads, then follows the processing until it is ready", async () => {
    const changed = vi.fn();
    const view = render(<VStreamPanel lecture={lecture()} onChanged={changed} />);
    pick();
    fireEvent.click(button(/^Upload$/));
    await screen.findByText(/VStream is processing/);
    expect(h.open).toHaveBeenCalledWith({ lecture_id: 4, filename: "a.mp4", size_bytes: 1 });
    expect(h.tus.mock.calls[0][0]).toBe("https://ingest.test/files/new");
    expect(h.polled.at(-1)).toEqual({ uuid: "new", skip: false });
    expect(changed).not.toHaveBeenCalled();
    h.status = up("new", "READY");
    view.rerender(<VStreamPanel lecture={lecture()} onChanged={changed} />);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    view.rerender(<VStreamPanel lecture={lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("new", "READY"), playing: "new" } })} onChanged={changed} />);
    expect(screen.getByText(/The video is ready/)).toBeTruthy();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(h.polled.at(-1)!.skip).toBe(true);
  });

  it("says why an upload stopped and keeps the file for another try", async () => {
    const { TusError } = await vi.importActual<typeof import("./tusUpload")>("./tusUpload");
    h.tus.mockRejectedValueOnce(new TusError("network"));
    render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    pick();
    fireEvent.click(button(/^Upload$/));
    await screen.findByText(/Check your connection/);
    expect((button(/^Upload$/) as HTMLButtonElement).disabled).toBe(false);
  });

  it("cancels without an error message", async () => {
    h.tus.mockImplementationOnce((_u, _f, o: { signal: AbortSignal }) => new Promise((_r, no) => o.signal.addEventListener("abort", () => no(o.signal.reason))));
    render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    pick();
    fireEvent.click(button(/^Upload$/));
    fireEvent.click(await screen.findByRole("button", { name: /Cancel upload/ }));
    await waitFor(() => expect(button(/^Upload$/)).toBeTruthy());
    expect(screen.queryByText(/failed|connection/i)).toBeNull();
  });

  it("after a reload an unfinished upload is not polled for ever", () => {
    render(<VStreamPanel lecture={lecture({ vstream: { ...up("old", "UPLOADING"), playing: null } })} onChanged={vi.fn()} />);
    expect(screen.getByText(/did not finish/)).toBeTruthy();
    expect(h.polled.every((p) => p.skip)).toBe(true);
  });

  it("a failed replacement: process it again, and remove takes the video that plays", async () => {
    h.reprocess.mockResolvedValue(up("bad", "PROCESSING"));
    const l = lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("bad", "FAILED", { failed_reason: "bad codec" }), playing: "good" } });
    render(<VStreamPanel lecture={l} onChanged={vi.fn()} />);
    expect(screen.getByText("bad codec")).toBeTruthy();
    fireEvent.click(button(/Remove the video/));
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith({ uuid: "good", remote: false }));
    await waitFor(() => expect(button(/Process again/)).toBeTruthy());
    fireEvent.click(button(/Process again/));
    await screen.findByText(/VStream is processing/);
    expect(h.reprocess).toHaveBeenCalledWith("bad");
  });

  it("deletes the VStream copy only when that is ticked", async () => {
    render(<VStreamPanel lecture={lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("v", "READY"), playing: "v" } })} onChanged={vi.fn()} />);
    fireEvent.click(button(/Remove the video/));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith({ uuid: "v", remote: true }));
  });
});
