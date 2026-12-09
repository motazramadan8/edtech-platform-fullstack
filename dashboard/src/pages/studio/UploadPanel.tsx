import { useState } from "react";
import { Dropzone } from "@/components/lib/Dropzone";
import { ErrorBox } from "@/components/lib/ui";
import { store } from "@/store";
import { useGetUploadTicketMutation, studioErrorMessage, type UploadTicket } from "@/services/studioApi";
import { t } from "@/i18n";
import { uploadTarget } from "./uploadTarget";
import { WriteAction } from "@/components/WriteAction";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

/** Send the file where the storage ticket says, reporting real progress from the browser's upload events. The staff
 *  token goes only to the API's own origin (uploadTarget); a ticket for another origin is refused before sending. */
function sendWithTicket(ticket: UploadTicket, file: File, onProgress: (pct: number) => void): Promise<unknown> {
  let target: ReturnType<typeof uploadTarget>;
  try {
    target = uploadTarget(ticket, API_URL);
  } catch {
    return Promise.reject({ status: "BAD_TICKET", data: { detail: t("studio.uploadFailed") } });
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(ticket.method, target.url);
    const token = store.getState().auth.accessToken;
    if (token && target.withToken) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let data: unknown = xhr.responseText;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject({ status: xhr.status, data: xhr.status === 413 ? { detail: t("studio.tooLarge") } : data });
    };
    xhr.onerror = () => reject({ status: "FETCH_ERROR", data: { detail: t("studio.uploadNetwork") } });
    const body = new FormData();
    body.append(ticket.field, file);
    xhr.send(body);
  });
}

export function UploadPanel({ lectureId, replacing, onUploaded }: { lectureId: number; replacing: boolean; onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticketFor] = useGetUploadTicketMutation();

  async function upload() {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const ticket = await ticketFor({ id: lectureId, filename: file.name, size: file.size }).unwrap();
      await sendWithTicket(ticket, file, setProgress);
      setFile(null);
      onUploaded();
    } catch (e) {
      setError(studioErrorMessage(e, t("studio.uploadFailed")));
    } finally {
      setProgress(null);
    }
  }

  return (
    <div>
      <ErrorBox message={error} />
      <Dropzone file={file} onFile={setFile} accept=".mp4,.m4v,.mov,.webm,video/mp4,video/quicktime,video/webm" hint={t("studio.uploadHint")}
        label={replacing ? t("studio.replaceVideo") : t("studio.dropVideo")} progress={progress} />
      {progress !== null && (
        <div style={{ marginTop: 10 }} aria-live="polite">
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={t("studio.uploading")}
            style={{ height: 8, borderRadius: 4, background: "var(--border-dim)", overflow: "hidden" }}>
            <div style={{ width: `${progress}%`, height: "100%", background: "var(--gold-500)", transition: "width .2s" }} />
          </div>
          <p style={{ fontSize: 12, color: "var(--text-300)", marginTop: 6 }}>{t("studio.uploadingPct", { pct: progress })}</p>
        </div>
      )}
      <WriteAction><button type="button" className="btn-primary" style={{ marginTop: 12 }} disabled={!file || progress !== null} onClick={upload}>
        {progress !== null ? t("studio.uploadingPct", { pct: progress }) : t("studio.upload")}
      </button></WriteAction>
    </div>
  );
}
