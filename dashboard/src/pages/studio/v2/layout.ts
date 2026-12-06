import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";

export type OutlineItem =
  | { kind: "chapter"; at: number; chapter: StudioChapter; index: number }
  | { kind: "question"; at: number; checkpoint: StudioCheckpoint };

/** Chapters and questions in one list, in time order (a chapter before a question at the same second). */
export function outlineItems(chapters: StudioChapter[], checkpoints: StudioCheckpoint[]): OutlineItem[] {
  const sorted = [...chapters].sort((a, b) => a.start_seconds - b.start_seconds);
  const items: OutlineItem[] = [
    ...sorted.map((chapter, index) => ({ kind: "chapter" as const, at: chapter.start_seconds, chapter, index })),
    ...checkpoints.map((checkpoint) => ({ kind: "question" as const, at: checkpoint.at_seconds, checkpoint })),
  ];
  return items.sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === "chapter" ? -1 : 1));
}

const STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Timeline ruler marks: a round step giving about six marks per screen width at this zoom. */
export function rulerMarks(duration: number, zoom: number): number[] {
  const step = STEPS.find((s) => duration / s <= 6 * zoom) ?? STEPS[STEPS.length - 1];
  const marks: number[] = [];
  // the end gets its own label, so no mark crowds it
  for (let s = 0; s < duration * (1 - 0.08 / zoom); s += step) marks.push(s);
  return marks;
}
