import { useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { fmtTime } from "../time";

import { rulerMarks } from "./layout";

const ZOOMS = [1, 2, 4] as const;

/**
 * The redesigned timeline: a ruler, a chapter track (only when given chapters, i.e. lecture_chapters is on), a
 * question track (only when given questions, i.e. interactive_questions is on), zoom, and the playhead. Clicking the
 * tracks moves the preview through `onSeek` (the page applies the student-view seek guard); clicking a question
 * selects it, as the old timeline's diamonds did, and never seeks.
 */
export function TimelineV2({ duration, current, chapters, checkpoints, showChapters, showQuestions, selectedId, onSeek, onSelectCheckpoint }: {
  duration: number;
  current: number;
  chapters: StudioChapter[];
  checkpoints: StudioCheckpoint[];
  showChapters: boolean;
  showQuestions: boolean;
  selectedId: number | null;
  /** absent: the tracks only mark (a VStream preview, whose own bar is the one scrubber) */
  onSeek?: (seconds: number) => void;
  onSelectCheckpoint?: (cp: StudioCheckpoint) => void;
}) {
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>(1);
  if (!duration) return <p className="text-xs text-ui-ink-muted">{t("studio.timelineNeedsDuration")}</p>;
  const pct = (s: number) => `${Math.min(100, Math.max(0, (s / duration) * 100))}%`;
  const sorted = [...chapters].sort((a, b) => a.start_seconds - b.start_seconds);
  const seekAt = onSeek && ((e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - r.left) / r.width) * duration);
  });
  const zi = ZOOMS.indexOf(zoom);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-ui-ink-soft">
        <h2 className="font-ui-display text-sm font-semibold text-ui-ink">{t("studio.timeline")}</h2>
        <div className="flex flex-wrap items-center gap-4">
          {showChapters && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[3px] bg-ui-primary" />{t("studio.chapters")}
            </span>
          )}
          {showQuestions && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rotate-45 rounded-[2px] bg-ui-accent ring-1 ring-ui-accent-ink" />{t("studio.v2.questionsLegend")}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <button type="button" className="grid size-8 place-items-center rounded-lg border border-ui-line-strong text-ui-ink-soft disabled:opacity-40"
              aria-label={t("studio.v2.zoomOut")} disabled={zi === 0} onClick={() => setZoom(ZOOMS[zi - 1])}><ZoomOut size={15} /></button>
            <span className="min-w-14 text-center tabular-nums" aria-live="polite">{t("studio.v2.zoom", { n: zoom })}</span>
            <button type="button" className="grid size-8 place-items-center rounded-lg border border-ui-line-strong text-ui-ink-soft disabled:opacity-40"
              aria-label={t("studio.v2.zoomIn")} disabled={zi === ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zi + 1])}><ZoomIn size={15} /></button>
          </span>
        </div>
      </div>

      {/* markers at either end stay inside the padding, so the timeline never overflows its card at 1x */}
      <div dir="ltr" className="overflow-x-auto overflow-y-hidden" role="group" aria-label={t("studio.timeline")} data-testid="studio-v2-timeline-scroll">
        <div className="px-2.5 py-1.5" style={{ width: `${zoom * 100}%`, minWidth: "100%" }}>
        <div className={cn("relative flex flex-col gap-1.5", onSeek && "[&>div]:cursor-pointer")}>
          <div className="relative h-5 text-[11px] text-ui-ink-muted tabular-nums" onClick={seekAt} data-testid="studio-v2-ruler">
            {rulerMarks(duration, zoom).map((s) => (
              <span key={s} className="absolute top-0 -translate-x-1/2 first:translate-x-0" style={{ left: pct(s) }}>{fmtTime(s)}</span>
            ))}
            <span className="absolute end-0 top-0">{fmtTime(duration)}</span>
          </div>

          {showChapters && (
            <div className="relative h-9 overflow-hidden rounded-lg bg-ui-sunken" onClick={seekAt} data-testid="studio-v2-chapter-track">
              {sorted.map((c, i) => {
                const end = sorted[i + 1]?.start_seconds ?? duration;
                const here = current >= c.start_seconds && current < end;
                return (
                  <div key={`${c.start_seconds}-${i}`} title={`${fmtTime(c.start_seconds)} ${c.title}`}
                    className={cn("absolute inset-y-0 flex items-center overflow-hidden rounded-lg border-e-2 border-ui-card px-2.5 text-xs font-semibold whitespace-nowrap",
                      here ? "bg-ui-primary text-ui-on-primary" : "text-ui-ink")}
                    style={{
                      left: pct(c.start_seconds), width: `calc(${pct(end)} - ${pct(c.start_seconds)})`,
                      background: here ? undefined : `color-mix(in srgb, var(--ui-brand-primary) ${i % 2 ? 14 : 26}%, var(--ui-surface-card))`,
                    }}>
                    <span dir="auto" className="truncate">{c.title}</span>
                  </div>
                );
              })}
            </div>
          )}

          {showQuestions && (
            <div className="relative h-8 rounded-lg bg-ui-sunken" onClick={seekAt} data-testid="studio-v2-question-track">
              {checkpoints.map((cp) => {
                const selected = cp.id === selectedId;
                return (
                  <button key={cp.id} type="button"
                    aria-label={t("studio.questionAt", { time: fmtTime(cp.at_seconds) })}
                    aria-pressed={selected}
                    title={`${fmtTime(cp.at_seconds)} · ${cp.question.text}`}
                    onClick={(e) => { e.stopPropagation(); onSelectCheckpoint?.(cp); }}
                    data-selected={selected || undefined}
                    className={cn("absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-ui-accent p-0 ring-1 ring-ui-accent-ink",
                      selected ? "size-5 outline-3 outline-offset-1 outline-ui-accent-ink/45" : "size-4",
                      onSelectCheckpoint ? "cursor-pointer" : "cursor-default")}
                    style={{ left: pct(cp.at_seconds) }} />
                );
              })}
            </div>
          )}

          <div aria-hidden className="pointer-events-none absolute top-5 bottom-0 w-0.5 -translate-x-1/2 bg-ui-bad" style={{ left: pct(current) }}>
            <span className="absolute -top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full bg-ui-bad" />
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
