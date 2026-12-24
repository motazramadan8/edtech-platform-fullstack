/** What a Speaking question costs a student in AI minutes, estimated while the teacher writes it (screen 56). */

/** A comfortable reading pace for a learner: words per second. */
const WORDS_PER_SECOND = 1.6;
/** Lead-in and tail around the reading that the recording also holds. */
const MARGIN_SECONDS = 4;

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function readingSeconds(text: string): number {
  return Math.round(wordCount(text) / WORDS_PER_SECOND);
}

/** The audio one attempt is expected to use, never more than the question's recording limit. */
export function attemptSeconds(text: string, maxRecording: number): number {
  const words = wordCount(text);
  if (!words) return 0;
  return Math.min(maxRecording, readingSeconds(text) + MARGIN_SECONDS);
}

/** Whole minutes for the course line ("≈ 6 min"), at least 1 once there is anything to count. */
export function roundMinutes(seconds: number): number {
  return seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0;
}
