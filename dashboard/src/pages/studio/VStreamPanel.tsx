/**
 * The studio's video panel while the signed feature `vstream_video` is on: upload to VStream, processing, ready, failed,
 * remove. The lecture keeps its current video until the new one is ready (the server puts it there). What the panel shows
 * after a reload comes from the lecture payload (`lecture.vstream`).
 */
import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Dropzone } from "@/components/lib/Dropzone";
import { ErrorBox } from "@/components/lib/ui";
import { WriteAction } from "@/components/WriteAction";
import {
  studioErrorMessage, useLazyRenewStudioPreviewQuery, useOpenVStreamUploadMutation, useGetVStreamUploadQuery, useRemoveVStreamVideoMutation, useReprocessVStreamVideoMutation,
  type StudioLecture, type VStreamUpload,
} from "@/services/studioApi";
import { t } from "@/i18n";
import { TusError, tusUpload, tusUrl } from "./tusUpload";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";
const POLL_MS = 5000;
const NOTE = "m-0 text-[13px] leading-relaxed";

/** The lecture's last upload from this browser: choosing the same file again goes on with it, also after the page or the
 *  browser was closed. `sent`: when the last byte left; until VStream reports, that is "processing", not "unfinished". The address (`url`) may be
 *  enough to write to the upload, so it goes as soon as it is not needed: with the last byte, or after a day. */
interface Kept { uuid: string; url?: string; file: string; at: number; sent?: number }
const KEEP_MS = 24 * 3600_000;   // the server gives an unfinished upload up after a day
const SENT_MS = 3600_000;
const KEPT = "studio.vstream.upload.";
const keptKey = (lectureId: number) => `${KEPT}${lectureId}`;
const fileId = (f: File) => [f.name, f.size, f.lastModified].join("|");
/** Entries older than a day, of any lecture. */
function dropOld() {
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(KEPT))) {
      let at = 0;
      try { at = (JSON.parse(localStorage.getItem(key) ?? "null") as Kept | null)?.at ?? 0; } catch { /* unreadable: dropped */ }
      if (!(Date.now() - at < KEEP_MS)) localStorage.removeItem(key);
    }
  } catch { /* storage blocked: nothing is kept */ }
}
function readKept(lectureId: number): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(keptKey(lectureId)) ?? "null") as Kept | null;
    if (k && Date.now() - k.at < KEEP_MS) return k;
    localStorage.removeItem(keptKey(lectureId));
    return null;
  } catch { return null; }
}
function writeKept(lectureId: number, kept: Kept | null) {
  try {
    if (kept) localStorage.setItem(keptKey(lectureId), JSON.stringify(kept)); else localStorage.removeItem(keptKey(lectureId));
  } catch { /* storage blocked: a new try starts from the beginning */ }
}

/** VStream publishes no list of its reasons, so the common ones are told by their words; "other" shows VStream's own text. */
function failReason(text: string): "format" | "damaged" | "noVideo" | "other" {
  if (/no (video|visual) (stream|track)|without (a )?video|audio.only/i.test(text)) return "noVideo";
  if (/codec|unsupported|format|container/i.test(text)) return "format";
  if (/corrupt|damaged|truncated|unreadable|moov|invalid data|could not be read/i.test(text)) return "damaged";
  return "other";
}

function tusMessage(e: unknown): string {
  if (e instanceof TusError) {
    return e.kind === "network" ? t("studio.vstream.stopped") : e.kind === "gone" ? t("studio.vstream.expired") : t("studio.uploadFailed");
  }
  return vstreamMessage(e, t("studio.uploadFailed"));
}

/** The server's refusals by their code, in the page's language (its own `detail` is Arabic only). */
function vstreamMessage(e: unknown, fallback: string): string {
  const code = (e as { data?: { code?: unknown } } | null)?.data?.code;
  return (typeof code === "string" && t(`studio.vstream.error.${code}`, { defaultValue: "" })) || studioErrorMessage(e, fallback);
}

export function VStreamPanel({ lecture, onChanged }: { lecture: StudioLecture; onChanged: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<string | null>(() => {   // the upload this page sent, or sent just before a reload
    dropOld();
    const k = readKept(lecture.id), known = lecture.vstream;
    if (k && known?.uuid === k.uuid && known.status !== "UPLOADING" && known.status !== "PROCESSING") writeKept(lecture.id, null);   // it ended while we were away
    return k?.sent && Date.now() - k.sent < SENT_MS && k.uuid === lecture.vstream?.uuid ? k.uuid : null;
  });
  const [removing, setRemoving] = useState(false);
  const [alsoRemote, setAlsoRemote] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const [offline, setOffline] = useState(false);
  const [fetchLecture] = useLazyRenewStudioPreviewQuery();
  const [open] = useOpenVStreamUploadMutation();
  const [reprocess, { isLoading: retrying }] = useReprocessVStreamVideoMutation();
  const [remove, { isLoading: deleting }] = useRemoveVStreamVideoMutation();

  const uuid = mine ?? lecture.vstream?.uuid ?? null;
  // sent from this page: VStream may still say "uploading" for a moment. Found after a reload: an upload that never ended.
  const waiting = (s: VStreamUpload["status"] | undefined) => s === "PROCESSING" || (mine !== null && (s === undefined || s === "UPLOADING"));
  const [seen, setSeen] = useState<VStreamUpload | null>(null);   // the newest answer about it on this page
  const video: VStreamUpload | null = seen?.uuid === uuid ? seen : lecture.vstream?.uuid === uuid ? lecture.vstream : null;
  const poll = progress === null && uuid !== null && waiting(video?.status);
  const { currentData: fresh } = useGetVStreamUploadQuery(uuid ?? "", { skip: !poll, pollingInterval: poll ? POLL_MS : 0 });
  if (fresh && fresh.uuid === uuid && fresh !== seen) setSeen(fresh);

  const told = useRef<string | null>(null);
  useEffect(() => {   // became ready or failed while we were watching: reload the lecture
    if (!seen || seen.uuid !== uuid || waiting(seen.status)) return;
    const key = `${seen.uuid}:${seen.status}`;
    if (told.current === key) return;
    told.current = key;
    writeKept(lecture.id, null);
    onChanged();
  });

  const busy = progress !== null;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => () => abort.current?.abort(), []);

  /** the upload to send `f` to: the unfinished one while it is still the lecture's latest, else a new one */
  async function target(f: File): Promise<Kept & { url: string }> {
    const kept = readKept(lecture.id);
    if (kept?.url && kept.file === fileId(f)) {
      const now = (await fetchLecture(lecture.id, false).unwrap()).vstream;
      if (now?.uuid === kept.uuid && now.status === "UPLOADING") return { ...kept, url: tusUrl(kept.url, API_URL) };
    }
    const ticket = await open({ lecture_id: lecture.id, filename: f.name, size_bytes: f.size }).unwrap();
    const url = tusUrl(ticket.tus_upload_url, API_URL);
    const fresh = { uuid: ticket.video_uuid, url, file: fileId(f), at: Date.now() };
    writeKept(lecture.id, fresh);
    return fresh;
  }

  async function upload() {
    if (!file || busy) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setError(null);
    setProgress(0);
    try {
      const to = await target(file);
      ctl.signal.throwIfAborted();
      await tusUpload(to.url, file, { onProgress: setProgress, onOffline: setOffline, signal: ctl.signal });
      writeKept(lecture.id, { ...to, url: undefined, sent: Date.now() });
      setMine(to.uuid);
      setFile(null);
    } catch (e) {
      if (e instanceof TusError && e.kind !== "network") writeKept(lecture.id, null);   // it cannot go on
      if (!ctl.signal.aborted) setError(tusMessage(e));
    } finally {
      setProgress(null);
      setOffline(false);
    }
  }

  async function act(run: () => Promise<unknown>) {
    setError(null);
    try { await run(); } catch (e) { setError(vstreamMessage(e, t("studio.vstream.actionFailed"))); return; }
    setRemoving(false);
    setAlsoRemote(false);
    onChanged();
  }

  const status = busy ? undefined : video?.status;
  const reason = failReason(video?.failed_reason ?? "");
  const processing = poll;
  const playing = lecture.vstream?.playing ?? null;   // may be older than `video`: a failed replacement leaves it
  const attach = status === "READY" && playing !== uuid && lecture.vstream?.uuid === uuid ? lecture.vstream?.attach : null;
  return (
    <div className="flex flex-col gap-3" data-vstream-panel>
      <ErrorBox message={error} />
      {processing && (
        <p role="status" className={`${NOTE} flex items-center gap-2`}>
          <Loader2 size={15} className="spin shrink-0" aria-hidden="true" />
          {video?.progress ? t("studio.vstream.processingPct", { pct: video.progress }) : t("studio.vstream.processing")}
        </p>
      )}
      {status === "READY" && playing === uuid && (
        <p role="status" className={`${NOTE} flex items-center gap-2`}><CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />{t("studio.vstream.ready")}</p>
      )}
      {attach && (
        <div role={attach === "failed" ? "alert" : "status"} className="flex flex-col gap-2 rounded-xl p-3">
          <p className={`${NOTE} flex items-center gap-2`}><AlertCircle size={15} className="shrink-0" aria-hidden="true" />{t(`studio.vstream.attach.${attach}`)}</p>
          <WriteAction><button type="button" className="btn-secondary self-start" disabled={retrying}
            onClick={() => void act(() => reprocess(video!.uuid).unwrap())}>{t("studio.vstream.attach.now")}</button></WriteAction>
        </div>
      )}
      {status === "FAILED" && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl p-3">
          <p className={`${NOTE} flex items-center gap-2`}><AlertCircle size={15} className="shrink-0" aria-hidden="true" />{t("studio.vstream.failed")}</p>
          <p className={NOTE}>{t(`studio.vstream.reason.${reason}`)}</p>
          {reason === "other" && video?.failed_reason && <p dir="ltr" className="m-0 text-start text-[11px] opacity-80">{video.failed_reason}</p>}
          <WriteAction><button type="button" className="btn-secondary self-start" disabled={retrying}
            onClick={() => void act(async () => { const v = await reprocess(video!.uuid).unwrap(); told.current = null; setSeen(v); })}>{t("studio.vstream.reprocess")}</button></WriteAction>
        </div>
      )}
      {(status === "UPLOADING" || status === "ABANDONED") && !processing && <p className={NOTE}>{t("studio.vstream.unfinished")}</p>}

      {!processing && (
        <>
          <Dropzone file={file} onFile={setFile} accept=".mp4,.mov,.mkv,.webm,video/mp4,video/quicktime,video/x-matroska,video/webm" maxSizeMb={4096}
            hint={t("studio.vstream.hint")} label={lecture.has_video ? t("studio.vstream.dropNew") : t("studio.vstream.drop")} progress={progress}
            detail={(size) => (busy ? t("studio.vstream.detailUploading", { size, pct: progress }) : t("studio.vstream.detailReplace", { size }))} />
          {busy && (
            <p role="status" className={NOTE}>{t(offline ? "studio.vstream.offline" : "studio.vstream.keepOpen")}</p>
          )}
          {lecture.has_video && !busy && <p className={NOTE}>{t("studio.vstream.keepsCurrent")}</p>}
          <div className="flex flex-wrap gap-2">
            <WriteAction><button type="button" className="btn-primary" disabled={!file || busy} onClick={() => void upload()}>
              {busy ? t("studio.vstream.uploading", { pct: progress }) : t("studio.upload")}
            </button></WriteAction>
            {busy && <button type="button" className="btn-secondary" onClick={() => abort.current?.abort()}>{t("studio.vstream.cancel")}</button>}
          </div>
        </>
      )}

      {playing && !busy && !processing && (removing ? (
        <div role="group" aria-label={t("studio.vstream.remove")} className="flex flex-col gap-2">
          <p className={NOTE}>{t("studio.vstream.removeAsk")}</p>
          <label className={`${NOTE} flex items-center gap-2`}>
            <input type="checkbox" checked={alsoRemote} onChange={(e) => setAlsoRemote(e.target.checked)} />{t("studio.vstream.removeRemote")}
          </label>
          <div className="flex flex-wrap gap-2">
            <WriteAction><button type="button" className="btn-danger" disabled={deleting}
              onClick={() => void act(async () => { await remove({ uuid: playing, remote: alsoRemote }).unwrap(); writeKept(lecture.id, null); setMine(null); setSeen(null); })}>{t("studio.vstream.removeYes")}</button></WriteAction>
            <button type="button" className="btn-secondary" onClick={() => { setRemoving(false); setAlsoRemote(false); }}>{t("studio.vstream.removeNo")}</button>
          </div>
        </div>
      ) : (
        <WriteAction><button type="button" className="btn-secondary self-start" onClick={() => setRemoving(true)}>{t("studio.vstream.remove")}</button></WriteAction>
      ))}
    </div>
  );
}
