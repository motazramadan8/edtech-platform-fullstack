/** The Speaking question form's draft, its body for the API and its checks (screen 56). */
import { t } from "@/i18n";
import { CRITERIA, type Criterion } from "@/services/speakingApi";
import type { BankQuestion } from "@/types/library";

export interface SpeakingDraft {
  reference_text: string;
  language: string;
  max_recording_seconds: string;
  max_attempts: string;
  points: Record<Criterion, string>;
}

export const DEFAULT_RECORDING_SECONDS = 30;
export const MAX_RECORDING_SECONDS = 30;
export const MIN_RECORDING_SECONDS = 5;
export const ATTEMPT_OPTIONS = [1, 2, 3, 4, 5];

export function speakingDraft(question: BankQuestion | null): SpeakingDraft {
  const s = question?.speaking;
  return {
    reference_text: s?.reference_text ?? "",
    language: s?.language ?? "en-US",
    max_recording_seconds: String(s?.max_recording_seconds ?? DEFAULT_RECORDING_SECONDS),
    max_attempts: String(s?.max_attempts ?? 2),
    points: {
      accuracy: String(s?.criteria_points.accuracy ?? 4),
      fluency: String(s?.criteria_points.fluency ?? 3),
      completeness: String(s?.criteria_points.completeness ?? 3),
    },
  };
}

export const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? 0 : Number(v));
export const speakingTotal = (d: SpeakingDraft) => CRITERIA.reduce((sum, c) => sum + num(d.points[c]), 0);

/** The body's `speaking` object, as the contract's SpeakingConfig. */
export function speakingBody(d: SpeakingDraft) {
  return {
    reference_text: d.reference_text.trim(),
    language: d.language,
    max_recording_seconds: num(d.max_recording_seconds),
    max_attempts: num(d.max_attempts),
    criteria_points: Object.fromEntries(CRITERIA.map((c) => [c, num(d.points[c])])) as Record<Criterion, number>,
  };
}

/** The first thing wrong with the form, as the text to show, or null. */
export function speakingProblem(d: SpeakingDraft): string | null {
  if (!d.reference_text.trim()) return t("aiSpeaking.errorReference");
  if (!/[\p{L}\p{N}]/u.test(d.reference_text)) return t("aiSpeaking.errorNoWords");   // the server's rule (speaking/text.py)
  const sec = num(d.max_recording_seconds);
  if (sec < MIN_RECORDING_SECONDS || sec > MAX_RECORDING_SECONDS) return t("aiSpeaking.errorRecording", { min: MIN_RECORDING_SECONDS, max: MAX_RECORDING_SECONDS });
  if (speakingTotal(d) <= 0) return t("aiSpeaking.errorPoints");
  return null;
}

