/**
 * The question's photo (staff_ui_v2): choose, preview, remove, with the type and size hint and the API's own message
 * when it refuses the file, and the photo's description under it. Controlled and save-less: the description goes with
 * the question, and the editor sends the photo after the question is saved (`useSetQuestionImageMutation`, multipart
 * `image` alone), so a question without a photo is saved exactly as before.
 */
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { Btn, Field, Input } from "@/components/kit/ui";
import { WriteAction } from "@/components/WriteAction";
import { QuestionPhoto } from "@/components/lib/QuestionPhoto";
import { useLazyGetQuestionQuery } from "@/services/libraryApi";

import { IMAGE_ALT_MAX, IMAGE_MAX_MB, IMAGE_TYPES, type ImageChange } from "./imageChange";

const PHOTO = "h-20 w-28 shrink-0 rounded-lg border border-ui-line bg-ui-sunken object-contain";

/** The saved photo. Its link may have ended since the list or the lesson was read: the question is read for a new one. */
function SavedPhoto({ questionId, url }: { questionId: number; url: string }) {
  const [readQuestion] = useLazyGetQuestionQuery();
  return (
    <QuestionPhoto src={url} alt={t("questionImage.alt")} className={PHOTO} noteClassName="m-0 w-28 shrink-0 text-xs text-ui-ink-muted"
      renew={async () => (await readQuestion(questionId).unwrap()).image_url} />
  );
}

export function QuestionImageField({ questionId, url, change, onChange, alt, onAlt, error, disabled = false }: {
  /** the saved question, for a fresh link to its photo */
  questionId?: number;
  /** the question's current photo (signed url), if it has one */
  url: string | null | undefined;
  change: ImageChange;
  onChange: (next: ImageChange) => void;
  /** the photo's description, for students who cannot see it */
  alt: string;
  onAlt: (next: string) => void;
  /** the API's message for the photo, shown under the field */
  error?: string | null;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const { file } = change;

  // the preview is made when a file is chosen (not in an effect) and released when replaced, removed or unmounted
  const preview = useRef<string | null>(null);
  const setPreview = (f: File | null) => {
    if (preview.current) URL.revokeObjectURL?.(preview.current);
    preview.current = f && typeof URL.createObjectURL === "function" ? URL.createObjectURL(f) : null;
    setLocal(preview.current);
  };
  useEffect(() => () => { if (preview.current) URL.revokeObjectURL?.(preview.current); }, []);
  useEffect(() => { if (!file && preview.current) { URL.revokeObjectURL?.(preview.current); preview.current = null; } }, [file]);
  const localShown = file ? local : null;

  function pick(f: File | undefined) {
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type)) { setRejected(t("questionImage.badType")); return; }
    if (f.size > IMAGE_MAX_MB * 1024 * 1024) { setRejected(t("questionImage.tooLarge", { mb: IMAGE_MAX_MB })); return; }
    setRejected(null);
    setPreview(f);
    if (!file) onAlt("");   // the description was of the photo that is being replaced
    onChange({ file: f, removed: false });
  }

  const shown = file ? localShown : change.removed ? null : url ?? null;
  const message = rejected ?? error ?? null;
  const labelId = "question-image-label";

  return (
    <div className="flex flex-col gap-2" data-question-image>
      <span id={labelId} className="text-[13px] font-semibold text-ui-ink-soft">{t("questionImage.label")}</span>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-ui-line-strong p-3">
        {shown ? (
          file || questionId === undefined
            ? <img src={shown} alt={t("questionImage.alt")} className={PHOTO} />
            : <SavedPhoto questionId={questionId} url={shown} />
        ) : (
          <div aria-hidden="true" className="grid h-20 w-28 shrink-0 place-items-center rounded-lg bg-ui-sunken text-ui-ink-muted">
            <ImagePlus size={22} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="m-0 text-xs text-ui-ink-muted">{shown ? (file ? t("questionImage.pending", { name: file.name }) : t("questionImage.current")) : t("questionImage.none")}</p>
          <div className="flex flex-wrap gap-2">
            <WriteAction><Btn size="sm" disabled={disabled} onClick={() => input.current?.click()}>
              <ImagePlus size={14} aria-hidden="true" /> {shown ? t("questionImage.replace") : t("questionImage.choose")}
            </Btn></WriteAction>
            {shown && (
              <WriteAction><Btn size="sm" tone="danger" disabled={disabled}
                onClick={() => { setRejected(null); setPreview(null); onChange({ file: null, removed: !!url }); onAlt(""); }}>
                <Trash2 size={14} aria-hidden="true" /> {t("questionImage.remove")}
              </Btn></WriteAction>
            )}
          </div>
        </div>
        <input ref={input} type="file" accept={IMAGE_TYPES.join(",")} hidden tabIndex={-1} aria-labelledby={labelId} data-testid="question-image-input"
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <span dir="auto" className={message ? "text-xs text-ui-bad" : "text-xs text-ui-ink-muted"} role={message ? "alert" : undefined}>
        {message ?? t("questionImage.hint", { mb: IMAGE_MAX_MB })}
      </span>
      {(file || (url && !change.removed)) && (
        <Field label={t("questionImage.altLabel")} hint={t("questionImage.altHint")}>
          <Input dir="auto" maxLength={IMAGE_ALT_MAX} value={alt} disabled={disabled} onChange={(e) => onAlt(e.target.value)} />
        </Field>
      )}
    </div>
  );
}
