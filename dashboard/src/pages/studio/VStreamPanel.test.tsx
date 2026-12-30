import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioLecture, VStreamUpload } from "@/services/studioApi";
import { VStreamPanel } from "./VStreamPanel";

const h = vi.hoisted(() => ({
  open: vi.fn(), remove: vi.fn(), reprocess: vi.fn(), tus: vi.fn(), lecture: vi.fn(),
  status: undefined as unknown, polled: [] as { uuid: string; skip: boolean }[],
}));
const mutation = (fn: (...a: unknown[]) => unknown) => [(...a: unknown[]) => ({ unwrap: async () => fn(...a) }), { isLoading: false }];
vi.mock("@/services/studioApi", async (orig) => ({
  ...(await orig<object>()),
  useOpenVStreamUploadMutation: () => mutation(h.open), useRemoveVStreamVideoMutation: () => mutation(h.remove),
  useLazyRenewStudioPreviewQuery: () => mutation(h.lecture),
  useReprocessVStreamVideoMutation: () => mutation(h.reprocess),
  useGetVStreamUploadQuery: (uuid: string, o: { skip: boolean }) => { h.polled.push({ uuid, skip: o.skip }); return { currentData: o.skip ? undefined : h.status }; },
}));
vi.mock("./tusUpload", async (orig) => ({ ...(await orig<object>()), tusUpload: h.tus }));
vi.mock("@/components/WriteAction", () => ({ WriteAction: ({ children }: { children: unknown }) => children }));

const up = (uuid: string, status: VStreamUpload["status"], extra = {}): VStreamUpload => ({ uuid, status, progress: 0, failed_reason: "", ...extra });
const lecture = (extra: Partial<StudioLecture> = {}) => ({ id: 4, video_source: "NONE", has_video: false, vstream: null, ...extra }) as StudioLecture;
const pick = () => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.mp4", { type: "video/mp4", lastModified: 5 })] } });
const button = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  for (const f of [h.open, h.remove, h.reprocess, h.tus, h.lecture]) f.mockReset();
  h.status = undefined; h.polled = []; localStorage.clear();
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
    expect(localStorage).toHaveLength(0);   // the upload address is not kept once the video is ready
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
    await screen.findByText(/goes on from where it stopped/);
    expect((button(/^Upload$/) as HTMLButtonElement).disabled).toBe(false);
  });

  it("the same file goes on with the unfinished upload, also after a reload; anything else starts a new one", async () => {
    const { TusError } = await vi.importActual<typeof import("./tusUpload")>("./tusUpload");
    const send = async () => { const n = h.tus.mock.calls.length; pick(); fireEvent.click(button(/^Upload$/)); await waitFor(() => expect(h.tus).toHaveBeenCalledTimes(n + 1)); };
    const stop = () => h.tus.mockRejectedValueOnce(new TusError("network"));
    stop();
    const first = render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    await send();
    await screen.findByText(/goes on from where it stopped/);
    first.unmount();
    h.lecture.mockResolvedValue(lecture({ vstream: { ...up("new", "UPLOADING"), playing: null } }));
    stop();
    const second = render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    await send();
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.tus.mock.calls[1][0]).toBe("https://ingest.test/files/new");
    await screen.findByText(/goes on from where it stopped/);
    second.unmount();
    // someone else uploaded for this lecture since: the old one would never be used
    h.lecture.mockResolvedValue(lecture({ vstream: { ...up("other", "UPLOADING"), playing: null } }));
    h.open.mockResolvedValue({ video_uuid: "new2", tus_upload_url: "https://ingest.test/files/new2" });
    h.tus.mockRejectedValueOnce(new TusError("gone"));
    render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    await send();
    expect(h.tus.mock.calls[2][0]).toBe("https://ingest.test/files/new2");
    await screen.findByText(/no longer valid/);
    expect(localStorage).toHaveLength(0);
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
    expect(screen.getByText(/format is not supported/)).toBeTruthy();
    expect(screen.queryByText("bad codec")).toBeNull();
    fireEvent.click(button(/Remove the video/));
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith({ uuid: "good", remote: false }));
    await waitFor(() => expect(button(/Process again/)).toBeTruthy());
    fireEvent.click(button(/Process again/));
    await screen.findByText(/VStream is processing/);
    expect(h.reprocess).toHaveBeenCalledWith("bad");
  });

  it("reloaded after the last byte but before VStream reported: processing, not unfinished", async () => {
    const first = render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    pick();
    fireEvent.click(button(/^Upload$/));
    await screen.findByText(/VStream is processing/);
    expect(JSON.stringify({ ...localStorage })).not.toContain("ingest.test");   // the address goes with the last byte
    first.unmount();
    const same = lecture({ vstream: { ...up("new", "UPLOADING"), playing: null } });
    const second = render(<VStreamPanel lecture={same} onChanged={vi.fn()} />);
    expect(screen.getByText(/VStream is processing/)).toBeTruthy();
    expect(h.polled.at(-1)).toEqual({ uuid: "new", skip: false });
    second.unmount();
    // VStream never reported: after an hour staff may go on by hand
    vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() + 2 * 3600_000);
    render(<VStreamPanel lecture={same} onChanged={vi.fn()} />);
    expect(screen.getByText(/did not finish/)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("forgets the upload address once the video ended while the page was closed, and when it is removed", async () => {
    const keep = () => localStorage.setItem("studio.vstream.upload.4", JSON.stringify({ uuid: "v", url: "u", file: "f", at: Date.now() }));
    keep();
    render(<VStreamPanel lecture={lecture({ vstream: { ...up("v", "UPLOADING"), playing: null } })} onChanged={vi.fn()} />);
    expect(localStorage).toHaveLength(1);   // still unfinished: kept
    cleanup();
    render(<VStreamPanel lecture={lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("v", "READY"), playing: "v" } })} onChanged={vi.fn()} />);
    expect(localStorage).toHaveLength(0);
    localStorage.setItem("studio.vstream.upload.77", JSON.stringify({ uuid: "o", url: "u", file: "f", at: Date.now() - 25 * 3600_000 }));
    localStorage.setItem("other", "1");
    cleanup();
    render(<VStreamPanel lecture={lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("v", "READY"), playing: "v" } })} onChanged={vi.fn()} />);
    expect(Object.keys(localStorage)).toEqual(["other"]);   // a day old, of another lecture: dropped; the rest is not ours
    localStorage.removeItem("other");
    keep();
    fireEvent.click(button(/Remove the video/));
    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(h.remove).toHaveBeenCalled());
    await waitFor(() => expect(localStorage).toHaveLength(0));
  });

  it("a refusal is said in the page's language, never as a code", async () => {
    render(<VStreamPanel lecture={lecture()} onChanged={vi.fn()} />);
    pick();
    for (const [data, said] of [[{ code: "size_invalid", detail: "حجم الملف غير صالح." }, /This file is empty/], [{ code: "brand_new", detail: "Server words" }, /Server words/],
      [{ code: "brand_new" }, /Upload failed/]] as const) {
      h.open.mockRejectedValueOnce({ status: 400, data });
      fireEvent.click(button(/^Upload$/));
      await screen.findByText(said);
      expect(screen.queryByText(new RegExp(data.code))).toBeNull();
    }
  });

  it("says a failure in words; only an unknown one shows VStream's own text", () => {
    for (const [raw, said, shown] of [["unsupported codec", /format is not supported/, false], ["moov atom not found", /damaged or incomplete/, false],
      ["no video stream", /has no picture/, false], ["E_WORKER_17", /contact support/, true]] as const) {
      render(<VStreamPanel lecture={lecture({ vstream: { ...up("x", "FAILED", { failed_reason: raw }), playing: null } })} onChanged={vi.fn()} />);
      expect(screen.getByText(said)).toBeTruthy();
      expect(screen.queryByText(raw) !== null).toBe(shown);
      cleanup();
    }
  });

  it("a ready video the lecture did not take: says so, and puts it there on request", async () => {
    const changed = vi.fn();
    h.reprocess.mockRejectedValueOnce({ status: 503, data: { code: "attach_failed" } }).mockResolvedValue(up("v", "READY"));
    const at = (attach: "retrying" | "failed" | null, playing: string | null = null) => lecture({ vstream: { ...up("v", "READY"), playing, attach } });
    const view = render(<VStreamPanel lecture={at("retrying")} onChanged={changed} />);
    expect(screen.getByText(/try again automatically/)).toBeTruthy();
    view.rerender(<VStreamPanel lecture={at("failed")} onChanged={changed} />);
    expect(screen.getByRole("alert").textContent).toMatch(/was not put on this lecture/);
    fireEvent.click(button(/Put it on the lecture/));
    await screen.findByText(/could not be put on this lecture/);
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(button(/Put it on the lecture/));
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(h.reprocess).toHaveBeenCalledWith("v");
    view.rerender(<VStreamPanel lecture={at(null, "v")} onChanged={changed} />);
    expect(screen.queryByRole("button", { name: /Put it on the lecture/ })).toBeNull();
    expect(screen.getByText(/The video is ready and/)).toBeTruthy();
  });

  it("deletes the VStream copy only when that is ticked", async () => {
    render(<VStreamPanel lecture={lecture({ video_source: "VSTREAM", has_video: true, vstream: { ...up("v", "READY"), playing: "v" } })} onChanged={vi.fn()} />);
    fireEvent.click(button(/Remove the video/));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith({ uuid: "v", remote: true }));
  });
});
