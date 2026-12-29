/** The marks and word notes of a pronunciation guide while the teacher edits them. The word numbers and the rules are the
 *  server's (backend/speaking/rhythm.py): split at white space, a piece without a letter or digit is no word. */
import type { GuideMark, GuideNote, GuideRhythm } from "@/services/speakingApi";

export const MARK_SIGN: Record<GuideMark, string> = { short_pause: "|", long_pause: "‖", end: "•", link: "‿" };
export const MARKS = Object.keys(MARK_SIGN) as GuideMark[];

export interface NoteDraft { hint: string; ipa: string; /** the word cut with hyphens: "ta-ble" */ split: string; stress: number }
export interface GuideDraft { marks: Record<number, GuideMark>; notes: Record<number, NoteDraft>; countInFluency: boolean }
export const EMPTY_NOTE: NoteDraft = { hint: "", ipa: "", split: "", stress: 0 };
export const EMPTY_GUIDE: GuideDraft = { marks: {}, notes: {}, countInFluency: false };

const ALNUM = /[\p{L}\p{N}]/u;
export const splitWords = (text: string) => text.split(/\s+/).filter((w) => ALNUM.test(w));
/** A word without the punctuation around it. */
export const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
/** The same word whatever its case and punctuation, as the server keys single-word recordings (rhythm.word_key). */
export const wordKey = (word: string) => bare(word).toLowerCase();
export const syllables = (split: string) => split.split("-").map((s) => s.trim()).filter(Boolean);

/** Whether the cut parts spell the word (the server refuses others). An empty cut is fine: no syllables. */
export function splitFits(split: string, word: string): boolean {
  const parts = syllables(split);
  // a word with a hyphen of its own cannot be cut with hyphens: compare without them
  return !parts.length || parts.join("").toLowerCase() === bare(word).toLowerCase();
}

export function fromRhythm(r: GuideRhythm, count: number): GuideDraft {
  return {
    marks: Object.fromEntries(r.marks.filter((m) => m.after < count).map((m) => [m.after, m.mark])),
    notes: Object.fromEntries(r.notes.filter((n) => n.index < count).map((n) => [n.index,
      { hint: n.hint ?? "", ipa: n.ipa ?? "", split: (n.syllables ?? []).join("-"), stress: n.stress ?? 0 }])),
    countInFluency: r.count_in_fluency,
  };
}

export function toRhythm(d: GuideDraft): GuideRhythm {
  const notes: GuideNote[] = [];
  for (const [index, n] of Object.entries(d.notes)) {
    const parts = syllables(n.split);
    const note: GuideNote = { index: Number(index) };
    if (n.hint.trim()) note.hint = n.hint.trim();
    const ipa = n.ipa.replace(/\//g, "").trim();
    if (ipa) note.ipa = ipa;
    if (parts.length) { note.syllables = parts; note.stress = Math.min(n.stress, parts.length - 1); }
    if (Object.keys(note).length > 1) notes.push(note);
  }
  return { marks: Object.entries(d.marks).map(([after, mark]) => ({ after: Number(after), mark })), notes, count_in_fluency: d.countInFluency };
}

/** The guide after the text was edited: what stands on words that did not change moves with them, the rest goes. */
export function moveWith(d: GuideDraft, before: string[], after: string[]): GuideDraft {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const same = before.length === after.length;
  const to = (i: number) => i < head || (same && i < after.length) ? i : i >= before.length - tail ? i + after.length - before.length : null;
  const move = <T,>(items: Record<number, T>, keep: (from: number, now: number) => boolean) => Object.fromEntries(
    Object.entries(items).flatMap(([k, v]) => { const now = to(Number(k)); return now !== null && keep(Number(k), now) ? [[now, v]] : []; })) as Record<number, T>;
  return {
    ...d,
    marks: move(d.marks, (from, now) => now < after.length - 1 || d.marks[from] === "end"),
    notes: move(d.notes, (from, now) => before[from] === after[now]),
  };
}
