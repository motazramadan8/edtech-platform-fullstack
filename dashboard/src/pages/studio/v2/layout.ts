import type { StudioChapter, StudioCheckpoint } from "@/services/studioApi";

export interface OutlineTree {
  /** questions before the first chapter (all of them when there are no chapters) */
  loose: StudioCheckpoint[];
  /** each chapter in time order, with the questions that fall inside it */
  groups: { chapter: StudioChapter; index: number; questions: StudioCheckpoint[] }[];
}

/** The outline as a tree: every question under the chapter it falls in, both in time order. */
export function outlineTree(chapters: StudioChapter[], checkpoints: StudioCheckpoint[]): OutlineTree {
  const sorted = [...chapters].sort((a, b) => a.start_seconds - b.start_seconds);
  const cps = [...checkpoints].sort((a, b) => a.at_seconds - b.at_seconds);
  const owner = (at: number) => sorted.reduce((found, c, i) => (c.start_seconds <= at ? i : found), -1);
  return {
    loose: cps.filter((cp) => owner(cp.at_seconds) < 0),
    groups: sorted.map((chapter, index) => ({ chapter, index, questions: cps.filter((cp) => owner(cp.at_seconds) === index) })),
  };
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
