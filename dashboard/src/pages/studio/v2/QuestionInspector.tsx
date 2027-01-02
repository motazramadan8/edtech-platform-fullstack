import { useState } from "react";
import { Check, Loader2, Pencil, Trash2 } from "lucide-react";
import { ErrorBox } from "@/components/lib/ui";
import { imageErrorMessage, useSaveQuestionMutation } from "@/services/libraryApi";
import { QuestionImageField } from "@/pages/questions/v2/QuestionImageField";
import { imageBody, NO_IMAGE_CHANGE, type ImageChange } from "@/pages/questions/v2/imageChange";
import { studioErrorMessage, type StudioCheckpoint, type StudioChoice } from "@/services/studioApi";
import { t } from "@/i18n";
import { QuestionPhoto } from "@/components/lib/QuestionPhoto";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";
import { WriteAction } from "@/components/WriteAction";

/**
 * The selected question, as the staff payload has it (staff already see the answers). "Edit" opens the studio's own
 * question window (same endpoints, same rules) and "Remove" is the old list's remove, both only for a staff member who
 * may edit the lecture. The question's text and choices live in the question bank: with `canEditQuestion` (the
 * bank's own change permission) they are edited here through the bank's update, the call the question bank page
 * makes, and the server applies the bank's rules (ownership included); otherwise they are shown read-only.
 */
export function QuestionInspector({ checkpoint: cp, canEdit, canEditQuestion = false, onEdit, onRemove, onJump, onQuestionSaved, renewPhoto }: {
  /** for the photo in the read-only view */
  renewPhoto?: () => Promise<string | null | undefined>;
  checkpoint: StudioCheckpoint;
  canEdit: boolean;
  canEditQuestion?: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onJump: () => void;
  /** after the bank saved the question: refresh the lecture's questions (marker, card, this panel) */
  onQuestionSaved?: () => void;
}) {
  const q = cp.question;
  const retry = cp.on_wrong === "retry";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-ui-display text-[15px] font-semibold">{t("studio.v2.selectedQuestion")}</h2>
        {canEdit && (
          <div className="flex items-center gap-1">
            <WriteAction><button type="button" aria-label={t("studio.editQuestion")} onClick={onEdit} data-edit-question
              className="grid size-9 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken"><Pencil size={16} /></button></WriteAction>
            <WriteAction><button type="button" aria-label={t("studio.removeQuestion")} onClick={onRemove}
              className="grid size-9 place-items-center rounded-lg text-ui-bad hover:bg-ui-bad-bg"><Trash2 size={16} /></button></WriteAction>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.time")}</span>
          <button type="button" onClick={onJump} dir="ltr" title={t("studio.v2.jumpHere")}
            className="h-9 rounded-lg border border-ui-line-strong px-2.5 text-start text-sm tabular-nums hover:bg-ui-sunken">{fmtTime(cp.at_seconds)}</button>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.type")}</span>
          <span className="flex h-9 items-center rounded-lg border border-ui-line-strong px-2.5 text-sm">{t(`studio.v2.types.${q.question_type}`, { defaultValue: q.question_type })}</span>
        </div>
      </div>

      {cp.past_end && <p role="note" className="rounded-lg bg-ui-warn-bg px-3 py-2 text-xs text-ui-warn">{t("studio.pastEndHint")}</p>}

      {canEditQuestion ? (
        <QuestionForm key={`${q.id}:${Boolean(q.image_url)}:${q.image_alt ?? ""}:${q.text}:${q.choices.map((c) => `${c.id}${c.text}${c.is_correct}`).join("|")}`}
          question={q} onSaved={onQuestionSaved} />
      ) : (
      <>
      <div className="flex flex-col gap-1.5">
        <span className="text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.questionText")}</span>
        <p dir="auto" className="rounded-lg border border-ui-line-strong px-2.5 py-2 text-sm">{q.text}</p>
      </div>

      {q.image_url && (
        <QuestionPhoto key={q.id} src={q.image_url} alt={q.image_alt || t("questionImage.altFallback")} className="max-h-40 w-full rounded-lg object-contain" renew={renewPhoto} />
      )}

      {q.choices.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.choices")}</span>
          <ul className="flex flex-col gap-1.5">
            {[...q.choices].sort((a, b) => a.order - b.order).map((c) => (
              <li key={c.id} dir="auto"
                className={cn("flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-sm",
                  c.is_correct ? "border-ui-good bg-ui-good-bg font-semibold" : "border-ui-line-strong")}>
                <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-full border", c.is_correct ? "border-ui-good bg-ui-good text-ui-card" : "border-ui-line-strong")}>
                  {c.is_correct && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1">{c.text}</span>
                {c.is_correct && <span className="text-xs text-ui-good">{t("studio.v2.correct")}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      </>
      )}

      <div className="flex items-center justify-between gap-3 rounded-lg bg-ui-sunken px-3 py-2.5 text-[13px]">
        <span>
          <span className="block text-[12px] text-ui-ink-muted">{t("studio.onWrong")}</span>
          <span className="font-semibold">{retry ? t("studio.policyRetry") : t("studio.policyContinue")}</span>
        </span>
        {/* the mockup's switch, as a read-only state: on = ask again until correct (seeking stays blocked either way) */}
        <span role="img" aria-label={retry ? t("studio.policyRetry") : t("studio.policyContinue")}
          className={cn("relative h-5 w-9 shrink-0 rounded-full", retry ? "bg-ui-primary" : "bg-ui-line-strong")}>
          <span className={cn("absolute top-0.5 size-4 rounded-full bg-ui-card transition-all", retry ? "end-0.5" : "start-0.5")} />
        </span>
      </div>

      {(cp.feedback_correct || cp.feedback_wrong) && (
        <div className="flex flex-col gap-2 text-[13px]">
          {cp.feedback_correct && (
            <div><span className="block text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.feedbackCorrect")}</span><p dir="auto">{cp.feedback_correct}</p></div>
          )}
          {cp.feedback_wrong && (
            <div><span className="block text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.feedbackWrong")}</span><p dir="auto">{cp.feedback_wrong}</p></div>
          )}
        </div>
      )}

      <p className="text-xs text-ui-ink-muted">{t("studio.attemptCount", { count: cp.attempts })}</p>
    </div>
  );
}

/**
 * The question's text and choices, edited in place. Saves with the question bank's own update (PATCH
 * dashboard/library/questions/<id>/, `saveQuestion`), sending only the text and the existing choices (ids kept, so
 * the bank updates them in place) and the photo's description when it changed: the type, the number of choices and everything else stay as they are.
 */
function QuestionForm({ question, onSaved }: { question: StudioCheckpoint["question"]; onSaved?: () => void }) {
  const initial = [...question.choices].sort((a, b) => a.order - b.order);
  const [text, setText] = useState(question.text);
  const [choices, setChoices] = useState<StudioChoice[]>(initial);
  const [error, setError] = useState<string | null>(null);
  const [image, setImage] = useState<ImageChange>(NO_IMAGE_CHANGE);
  const [alt, setAlt] = useState(question.image_alt ?? "");
  const [imageError, setImageError] = useState<string | null>(null);
  const [save, { isLoading }] = useSaveQuestionMutation();
  const multi = question.question_type === "MULTI_SELECT";
  const fixedText = question.question_type === "TRUE_FALSE";
  const imageChanged = image.file !== null || image.removed;
  const altChanged = !imageChanged && alt.trim() !== (question.image_alt ?? "");   // with another photo it goes in the photo's own request
  const textChanged = text !== question.text
    || choices.some((c, i) => c.text !== initial[i].text || c.is_correct !== initial[i].is_correct);
  const changed = imageChanged || altChanged || textChanged;

  const mark = (i: number) => setChoices(choices.map((c, j) =>
    multi ? (j === i ? { ...c, is_correct: !c.is_correct } : c) : { ...c, is_correct: j === i }));

  async function submit() {
    setError(null);
    setImageError(null);
    try {
      if (textChanged || altChanged) {
        await save({
          id: question.id,
          body: {
            ...(textChanged && { text, choices: choices.map((c, i) => ({ id: c.id, text: c.text, is_correct: c.is_correct, order: i })) }),
            ...(altChanged && { image_alt: alt.trim() }),
          },
        }).unwrap();
      }
      if (imageChanged) {
        try { await save({ id: question.id, body: imageBody(image.file, alt) }).unwrap(); setImage(NO_IMAGE_CHANGE); }
        catch (e) { setImageError(imageErrorMessage(e)); setError(t("questionImage.saveFailed")); return; }   // no onSaved: the refetch would remount the form and drop the error and the chosen file
      }
      onSaved?.();
    } catch (e) { setError(studioErrorMessage(e, t("studio.saveFailed"))); }
  }

  return (
    <form className="flex flex-col gap-3" aria-label={t("studio.v2.selectedQuestion")}
      onSubmit={(e) => { e.preventDefault(); if (changed && !isLoading) void submit(); }}>
      <label className="flex flex-col gap-1.5 text-[12.5px] font-semibold text-ui-ink-soft">
        {t("studio.v2.questionText")}
        <textarea dir="auto" rows={2} className="ce-input font-normal" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {choices.length > 0 && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.choices")}</legend>
          {choices.map((c, i) => (
            <div key={c.id} className={cn("flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5",
              c.is_correct ? "border-ui-good bg-ui-good-bg" : "border-ui-line-strong")}>
              <input type={multi ? "checkbox" : "radio"} name={`studio-q-${question.id}`} checked={c.is_correct} onChange={() => mark(i)}
                aria-label={t("studio.v2.markCorrect", { text: c.text })} className="size-4 shrink-0 accent-ui-good" />
              <input dir="auto" className="ce-input min-w-0 flex-1" value={c.text} disabled={fixedText}
                aria-label={t("studio.v2.choiceText", { n: i + 1 })}
                onChange={(e) => setChoices(choices.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
            </div>
          ))}
        </fieldset>
      )}
      <QuestionImageField questionId={question.id} url={question.image_url} change={image} onChange={setImage}
        alt={alt} onAlt={setAlt} error={imageError} />
      <p className="text-xs text-ui-ink-muted">{t("studio.v2.bankNote")}</p>
      <ErrorBox message={error} />
      <div className="flex items-center gap-2">
        <WriteAction><button type="submit" className="btn-primary" disabled={!changed || isLoading}>
          {isLoading && <Loader2 size={13} className="spin" />} {t("studio.v2.saveQuestion")}
        </button></WriteAction>
        {changed && (
          <button type="button" className="btn-secondary" disabled={isLoading}
            onClick={() => { setText(question.text); setChoices(initial); setImage(NO_IMAGE_CHANGE); setAlt(question.image_alt ?? ""); setImageError(null); setError(null); }}>
            {t("studio.v2.resetQuestion")}
          </button>
        )}
      </div>
    </form>
  );
}
