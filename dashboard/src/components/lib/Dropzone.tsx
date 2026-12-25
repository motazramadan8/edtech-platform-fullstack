import { useId, useRef, useState } from "react";
import { FileUp, X, File as FileIcon } from "lucide-react";
import { t } from "@/i18n";

export interface DropzoneProps {
  file: File | null;
  onFile: (file: File | null) => void;
  /** MIME types / extensions, as for <input accept> */
  accept?: string;
  /** shown under the main prompt, e.g. "MP4, MOV or WEBM · up to 2 GB" */
  hint?: string;
  maxSizeMb?: number;
  disabled?: boolean;
  label?: string;
  /** name of the file already stored on the server (edit mode) */
  currentName?: string | null;
  /** 0–100 while uploading */
  progress?: number | null;
  /** the line under the file's name, from its readable size; default: size and progress, or how to replace it */
  detail?: (size: string) => string;
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function matchesAccept(file: File, accept?: string) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  return accept.split(",").map((a) => a.trim().toLowerCase()).some((a) =>
    a.startsWith(".") ? name.endsWith(a) : a.endsWith("/*") ? file.type.startsWith(a.slice(0, -1)) : file.type === a,
  );
}

/** Drag-and-drop file area (also click / Enter / Space to browse). */
export function Dropzone({ file, onFile, accept, hint, maxSizeMb, disabled, label = t("dropzone.dragDropAFile"), currentName, progress, detail }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploading = progress !== null && progress !== undefined;

  function take(f: File | undefined | null) {
    setError(null);
    if (!f) return;
    if (!matchesAccept(f, accept)) { setError(t("dropzone.unsupportedType", { name: f.name })); return; }
    if (maxSizeMb && f.size > maxSizeMb * 1024 * 1024) { setError(t("dropzone.tooLarge", { name: f.name, size: formatBytes(f.size), limit: maxSizeMb >= 1024 ? `${maxSizeMb / 1024} GB` : `${maxSizeMb} MB` })); return; }
    onFile(f);
  }

  const border = error ? "rgba(239,68,68,0.6)" : over ? "var(--blue-400)" : "var(--border-dim)";

  return (
    <div>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-describedby={hintId}
        onClick={() => !disabled && !uploading && inputRef.current?.click()}
        onKeyDown={(e) => { if (!disabled && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); inputRef.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragEnter={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled && !uploading) take(e.dataTransfer.files?.[0]); }}
        style={{
          borderRadius: 12, border: `1.5px dashed ${border}`, padding: file ? "14px 16px" : "26px 16px",
          background: over ? "rgba(58,143,224,0.08)" : "rgba(255,255,255,0.015)", transition: "all .15s",
          cursor: disabled || uploading ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, textAlign: file ? "start" : "center",
          outline: "none",
        }}
        className="dropzone"
      >
        {file ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 36, height: 36, borderRadius: 9, background: "rgba(58,143,224,0.15)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <FileIcon size={17} style={{ color: "var(--blue-400)" }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, color: "var(--text-100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</div>
              <div style={{ fontSize: 11, color: "var(--text-500)" }}>
                {detail ? detail(formatBytes(file.size)) : <>{formatBytes(file.size)}{uploading ? t("dropzone.uploadingProgress", { progress }) : t("dropzone.clickOrDropToReplace")}</>}
              </div>
              {uploading && (
                <div role="progressbar" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100}
                  style={{ height: 4, borderRadius: 4, background: "var(--border-dim)", marginTop: 8, overflow: "hidden" }}>
                  <div style={{ width: `${progress}%`, height: "100%", background: "var(--blue-400)", transition: "width .2s" }} />
                </div>
              )}
            </div>
            {!uploading && (
              <button type="button" className="btn-secondary" aria-label={t("dropzone.removeFile")} style={{ padding: "4px 8px" }}
                onClick={(e) => { e.stopPropagation(); onFile(null); }}>
                <X size={12} />
              </button>
            )}
          </div>
        ) : (
          <>
            <FileUp size={26} style={{ color: over ? "var(--blue-400)" : "var(--text-500)", margin: "0 auto 8px", display: "block" }} />
            <div style={{ fontSize: 13, color: "var(--text-100)", fontWeight: 500 }}>
              {over ? t("dropzone.dropToAdd") : <>{label} {t("dropzone.or")}{" "}<span style={{ color: "var(--blue-400)", textDecoration: "underline" }}>{t("dropzone.browse")}</span></>}
            </div>
            {currentName && <div style={{ fontSize: 11, color: "var(--text-300)", marginTop: 6 }}>{t("dropzone.current")}{" "}{currentName}</div>}
          </>
        )}
      </div>
      <div id={hintId} style={{ fontSize: 11, color: error ? "var(--legacy-bad-ink, #FCA5A5)" : "var(--text-500)", marginTop: 6 }}>{error ?? hint}</div>
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
