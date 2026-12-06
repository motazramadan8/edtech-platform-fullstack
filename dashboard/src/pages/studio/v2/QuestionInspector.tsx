import { Check, Pencil, Trash2 } from "lucide-react";
import type { StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";

/**
 * The selected question, as the staff payload has it (staff already see the answers). Read-only here: "Edit" opens
 * the studio's own question window (same endpoints, same rules) and "Remove" is the old list's remove, both only for
 * a staff member who may edit the lecture. The question's own text and choices live in the question bank.
 */
export function QuestionInspector({ checkpoint: cp, canEdit, onEdit, onRemove, onJump }: {
  checkpoint: StudioCheckpoint;
  canEdit: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onJump: () => void;
}) {
  const q = cp.question;
  const retry = cp.on_wrong === "retry";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-ui-display text-[15px] font-semibold">{t("studio.v2.selectedQuestion")}</h2>
        {canEdit && (
          <div className="flex items-center gap-1">
            <button type="button" aria-label={t("studio.editQuestion")} onClick={onEdit}
              className="grid size-9 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken"><Pencil size={16} /></button>
            <button type="button" aria-label={t("studio.removeQuestion")} onClick={onRemove}
              className="grid size-9 place-items-center rounded-lg text-ui-bad hover:bg-ui-bad-bg"><Trash2 size={16} /></button>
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

      <div className="flex flex-col gap-1.5">
        <span className="text-[12.5px] font-semibold text-ui-ink-soft">{t("studio.v2.questionText")}</span>
        <p dir="auto" className="rounded-lg border border-ui-line-strong px-2.5 py-2 text-sm">{q.text}</p>
      </div>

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
