import { ListTree, Pencil, Plus } from "lucide-react";
import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";
import { outlineTree } from "./layout";
import { WriteAction } from "@/components/WriteAction";

/**
 * The lecture outline: chapters (only when given, i.e. lecture_chapters is on) with their questions indented under
 * them (only when given, i.e. interactive_questions is on), in time order. A row moves the preview there (through
 * the page's guarded seek) and selects it for the inspector. The two buttons appear only when the page allows them.
 */
export function StudioOutline({ chapters, checkpoints, current, selectedId, onChapter, onQuestion, onEditChapters, onAddQuestion }: {
  chapters: StudioChapter[];
  checkpoints: StudioCheckpoint[];
  current: number;
  selectedId: number | null;
  onChapter: (chapter: StudioChapter) => void;
  onQuestion: (cp: StudioCheckpoint) => void;
  /** set only while chapters are on */
  onEditChapters?: () => void;
  /** set only while a question may be added (the same rule as the old "Add question" button) */
  onAddQuestion?: () => void;
}) {
  const { loose, groups } = outlineTree(chapters, checkpoints);
  const currentChapter = groups.filter((g) => g.chapter.start_seconds <= current).length - 1;

  const question = (cp: StudioCheckpoint) => (
    <li key={cp.id}>
      <button type="button" onClick={() => onQuestion(cp)} aria-pressed={cp.id === selectedId}
        className={cn("flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-start text-[13px] text-ui-ink-soft hover:bg-ui-sunken",
          cp.id === selectedId && "bg-ui-tint-accent font-semibold text-ui-ink outline-[1.5px] -outline-offset-[1.5px] outline-ui-accent-ink")}>
        <span aria-hidden className="size-2.5 shrink-0 rotate-45 rounded-[2px] bg-ui-accent ring-1 ring-ui-accent-ink" />
        <span dir="auto" className="min-w-0 flex-1 truncate">{cp.question.text}</span>
        {cp.past_end && <span className="rounded-md bg-ui-warn-bg px-1.5 text-[11px] text-ui-warn">{t("studio.pastEnd")}</span>}
        <span dir="ltr" className="text-xs tabular-nums">{fmtTime(cp.at_seconds)}</span>
      </button>
    </li>
  );

  return (
    <section aria-labelledby="studio-v2-outline" className="flex min-h-0 flex-col gap-2 rounded-2xl border border-ui-line bg-ui-card p-4">
      <h2 id="studio-v2-outline" className="mb-1 flex items-center gap-2 font-ui-display text-[15px] font-semibold">
        <ListTree size={16} className="text-ui-primary-ink" /> {t("studio.v2.outline")}
      </h2>
      {!loose.length && !groups.length && <p className="text-xs text-ui-ink-muted">{t("studio.v2.outlineEmpty")}</p>}
      <ol className="flex flex-col gap-1">
        {loose.map(question)}
        {groups.map(({ chapter, index, questions }) => (
          <li key={`c-${index}`}>
            <button type="button" onClick={() => onChapter(chapter)}
              className={cn("flex w-full items-center gap-2 rounded-xl px-2 py-2 text-start text-[13.5px] font-semibold hover:bg-ui-sunken",
                index === currentChapter && "bg-ui-tint-primary")}>
              <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]"
                style={{ background: `color-mix(in srgb, var(--ui-primary-ink) ${Math.round(35 + (65 * (index + 1)) / groups.length)}%, var(--ui-surface-card))` }} />
              <span dir="auto" className="min-w-0 flex-1 truncate">{chapter.title || t("studio.v2.untitledChapter")}</span>
              <span dir="ltr" className="text-xs font-normal text-ui-ink-muted tabular-nums">{fmtTime(chapter.start_seconds)}</span>
            </button>
            {questions.length > 0 && (
              <ol aria-label={chapter.title || t("studio.v2.untitledChapter")} className="ms-3.5 mt-1 flex flex-col gap-1 border-s-2 border-ui-line ps-2">
                {questions.map(question)}
              </ol>
            )}
          </li>
        ))}
      </ol>
      {(onEditChapters || onAddQuestion) && (
        <div className="mt-auto grid grid-cols-2 gap-2 pt-2">
          {onEditChapters && (
            <WriteAction><button type="button" onClick={onEditChapters} data-action="edit-chapters"
              className={cn("inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-ui-line-strong bg-ui-card text-[13px] font-semibold text-ui-primary-ink",
                !onAddQuestion && "col-span-2")}>
              <Pencil size={13} /> {t("studio.v2.editChapters")}
            </button></WriteAction>
          )}
          {onAddQuestion && (
            <WriteAction><button type="button" onClick={onAddQuestion}
              className={cn("inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ui-primary text-[13px] font-semibold text-ui-on-primary hover:opacity-90",
                !onEditChapters && "col-span-2")}>
              <Plus size={14} /> {t("studio.addQuestion")}
            </button></WriteAction>
          )}
        </div>
      )}
    </section>
  );
}
