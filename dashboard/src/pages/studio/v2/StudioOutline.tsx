import { ListTree, Pencil, Plus } from "lucide-react";
import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";
import { outlineItems } from "./layout";

/**
 * The lecture outline: chapters (only when given, i.e. lecture_chapters is on) and questions (only when given, i.e.
 * interactive_questions is on), in time order. A row moves the preview there (through the page's guarded seek) and
 * selects it for the inspector. The two buttons appear only when the page allows them.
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
  const items = outlineItems(chapters, checkpoints);
  const chapterCount = chapters.length;
  const starts = [...chapters].map((c) => c.start_seconds).sort((a, b) => a - b);
  const currentChapter = starts.filter((s) => s <= current).length - 1;

  return (
    <section aria-labelledby="studio-v2-outline" className="flex min-h-0 flex-col gap-2 rounded-2xl border border-ui-line bg-ui-card p-4">
      <h2 id="studio-v2-outline" className="mb-1 flex items-center gap-2 font-ui-display text-[15px] font-semibold">
        <ListTree size={16} className="text-ui-primary-ink" /> {t("studio.v2.outline")}
      </h2>
      {!items.length && <p className="text-xs text-ui-ink-muted">{t("studio.v2.outlineEmpty")}</p>}
      <ol className="flex flex-col gap-1">
        {items.map((item) => item.kind === "chapter" ? (
          <li key={`c-${item.index}`}>
            <button type="button" onClick={() => onChapter(item.chapter)}
              className={cn("flex w-full items-center gap-2 rounded-xl px-2 py-2 text-start text-[13.5px] font-semibold hover:bg-ui-sunken",
                item.index === currentChapter && "bg-ui-tint-primary")}>
              <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]"
                style={{ background: `color-mix(in srgb, var(--ui-primary-ink) ${Math.round(35 + (65 * (item.index + 1)) / Math.max(chapterCount, 1))}%, var(--ui-surface-card))` }} />
              <span dir="auto" className="min-w-0 flex-1 truncate">{item.chapter.title || t("studio.v2.untitledChapter")}</span>
              <span dir="ltr" className="text-xs font-normal text-ui-ink-muted tabular-nums">{fmtTime(item.chapter.start_seconds)}</span>
            </button>
          </li>
        ) : (
          <li key={`q-${item.checkpoint.id}`}>
            <button type="button" onClick={() => onQuestion(item.checkpoint)} aria-pressed={item.checkpoint.id === selectedId}
              className={cn("flex w-full items-center gap-2 rounded-xl py-1.5 pe-2 text-start text-[13px] text-ui-ink-soft hover:bg-ui-sunken",
                chapterCount ? "ms-4 w-[calc(100%-1rem)] ps-2" : "ps-2",
                item.checkpoint.id === selectedId && "bg-ui-tint-accent font-semibold text-ui-ink outline-[1.5px] -outline-offset-[1.5px] outline-ui-accent-ink")}>
              <span aria-hidden className="size-2.5 shrink-0 rotate-45 rounded-[2px] bg-ui-accent-ink" />
              <span dir="auto" className="min-w-0 flex-1 truncate">{item.checkpoint.question.text}</span>
              {item.checkpoint.past_end && <span className="rounded-md bg-ui-warn-bg px-1.5 text-[11px] text-ui-warn">{t("studio.pastEnd")}</span>}
              <span dir="ltr" className="text-xs tabular-nums">{fmtTime(item.checkpoint.at_seconds)}</span>
            </button>
          </li>
        ))}
      </ol>
      {(onEditChapters || onAddQuestion) && (
        <div className="mt-auto grid grid-cols-2 gap-2 pt-2">
          {onEditChapters && (
            <button type="button" onClick={onEditChapters}
              className={cn("inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-ui-line-strong bg-ui-card text-[13px] font-semibold text-ui-primary-ink",
                !onAddQuestion && "col-span-2")}>
              <Pencil size={13} /> {t("studio.v2.editChapters")}
            </button>
          )}
          {onAddQuestion && (
            <button type="button" onClick={onAddQuestion}
              className={cn("inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ui-accent text-[13px] font-semibold text-ui-on-accent",
                !onEditChapters && "col-span-2")}>
              <Plus size={14} /> {t("studio.addQuestion")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
