import { CRITERIA, type PointsMap, type SpeakingReview } from "@/services/speakingApi";

const num = (v: string | number | undefined) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
/** The criterion's points as a number (the backend sends decimal strings). */
export const pointOf = (p: PointsMap | null | undefined, c: (typeof CRITERIA)[number]) => num(p?.[c]);
/** A score for display: at most one decimal ("3.68" -> "3.7", "4.00" -> "4"). Display only: what is sent is never rounded by this. */
export const pointsText = (n: number) => String(Math.round(n * 10) / 10);
export const pointsTotal = (p: PointsMap | null | undefined) => CRITERIA.reduce((n, c) => n + pointOf(p, c), 0);

/** What the grading screen may show of a record's `speaking`: only a real recording, and only with the feature on. */
export const hasRecording = (s: SpeakingReview | undefined): s is SpeakingReview => !!s && !!s.recording_id;

/** An answer that belongs on the Speaking review: a real recording, or no recording because the minutes ran out / it was skipped. */
export const isSpeakingAnswer = (s: SpeakingReview | undefined): s is SpeakingReview => !!s && (!!s.recording_id || !!s.minutes_ran_out || !!s.minutes_used_up || !!s.skipped || s.decision !== undefined);

/** The Arabic criterion a word error belongs to. The service's raw types are English; an unknown one is neutral ("other"). */
const TYPE_CRITERION: Record<string, "accuracy" | "fluency" | "completeness"> = {
  mispronounced: "accuracy", mispronunciation: "accuracy", accuracy: "accuracy", substitution: "accuracy", wrong: "accuracy",
  incomplete: "completeness", omission: "completeness", omitted: "completeness", missing: "completeness", completeness: "completeness",
  fluency: "fluency", pause: "fluency", unexpected_break: "fluency", monotone: "fluency", missing_break: "fluency",
};
export const errorTypeKey = (type: string | undefined): string => `aiSpeaking.errorTypes.${(type && TYPE_CRITERION[type.toLowerCase()]) || "other"}`;
