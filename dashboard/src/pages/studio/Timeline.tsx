import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";
import { t } from "@/i18n";
import { fmtTime } from "./time";
import { WriteAction } from "@/components/WriteAction";

/**
 * The whole lecture on one bar: chapters as alternating segments with their titles, questions as diamonds, the
 * playhead. Click anywhere to move the preview there; click a diamond to edit its question.
 */
export function Timeline({ duration, current, chapters, checkpoints, onSeek, onEditCheckpoint }: {
  duration: number;
  current: number;
  chapters: StudioChapter[];
  checkpoints: StudioCheckpoint[];
  /** absent: the tracks only mark (a VStream preview, whose own bar is the one scrubber) */
  onSeek?: (t: number) => void;
  onEditCheckpoint?: (cp: StudioCheckpoint) => void;
}) {
  if (!duration) return <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studio.timelineNeedsDuration")}</p>;
  const pct = (s: number) => `${Math.min(100, Math.max(0, (s / duration) * 100))}%`;
  const sorted = [...chapters].sort((a, b) => a.start_seconds - b.start_seconds);
  const ticks = Array.from({ length: 5 }, (_, i) => (duration * i) / 4);

  return (
    <div dir="ltr" aria-label={t("studio.timeline")} role="group">
      <div
        onClick={onSeek && ((e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onSeek(((e.clientX - r.left) / r.width) * duration);
        })}
        style={{ position: "relative", height: 54, borderRadius: 10, background: "var(--navy-800, rgba(255,255,255,0.04))", border: "1px solid var(--border-dim)", cursor: onSeek ? "pointer" : "default", overflow: "hidden" }}
        data-testid="studio-timeline"
      >
        {sorted.map((c, i) => {
          const end = sorted[i + 1]?.start_seconds ?? duration;
          return (
            <div key={`${c.start_seconds}-${i}`} title={`${fmtTime(c.start_seconds)} ${c.title}`}
              style={{
                position: "absolute", top: 0, bottom: 22, left: pct(c.start_seconds), width: `calc(${pct(end)} - ${pct(c.start_seconds)})`,
                background: i % 2 ? "rgba(58,143,224,0.18)" : "rgba(58,143,224,0.30)", borderInlineStart: "2px solid var(--blue-400)",
                padding: "3px 6px", fontSize: 11, color: "var(--text-100)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }}>
              {c.title}
            </div>
          );
        })}
        {checkpoints.map((cp) => (
          <WriteAction><button key={cp.id} type="button"
            aria-label={t("studio.questionAt", { time: fmtTime(cp.at_seconds) })}
            title={`${fmtTime(cp.at_seconds)} · ${cp.question.text}`}
            onClick={(e) => { e.stopPropagation(); onEditCheckpoint?.(cp); }}
            style={{
              position: "absolute", bottom: 5, left: pct(cp.at_seconds), width: 13, height: 13, transform: "translateX(-50%) rotate(45deg)",
              background: cp.on_wrong === "retry" ? "var(--gold-500)" : "var(--gold-600)", border: "2px solid var(--navy-950)", borderRadius: 3, cursor: "pointer", padding: 0,
            }} /></WriteAction>
        ))}
        <div aria-hidden style={{ position: "absolute", top: 0, bottom: 0, left: pct(current), width: 2, background: "var(--text-100)", boxShadow: "0 0 6px rgba(0,0,0,0.6)" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-500)", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
        {ticks.map((s) => <span key={s}>{fmtTime(s)}</span>)}
      </div>
    </div>
  );
}
