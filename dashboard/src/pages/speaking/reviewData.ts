import { CRITERIA, type PointsMap, type SpeakingReview } from "@/services/speakingApi";

const num = (v: string | number | undefined) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
/** The criterion's points as a number (the backend sends decimal strings). */
export const pointOf = (p: PointsMap | null | undefined, c: (typeof CRITERIA)[number]) => num(p?.[c]);
export const pointsTotal = (p: PointsMap | null | undefined) => CRITERIA.reduce((n, c) => n + pointOf(p, c), 0);

/** What the grading screen may show of a record's `speaking`: only a real recording, and only with the feature on. */
export const hasRecording = (s: SpeakingReview | undefined): s is SpeakingReview => !!s && !!s.recording_id;
