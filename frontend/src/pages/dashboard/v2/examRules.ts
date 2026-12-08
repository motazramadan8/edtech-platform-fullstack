/**
 * The exam start screen's closing line (Exam board: "ينتهي اليوم الساعة 8 م"), from the assessment's optional
 * closes_at (courses.assessment_rules). Nothing without a close date. Shown in the platform's time zone
 * (Africa/Cairo, like the server's TIME_ZONE) wherever the student's device is (Supervisor 22:35).
 */
import { uiLocale } from "@/lib/format";

export const EXAM_TIME_ZONE = "Africa/Cairo";

/** The calendar day of `d` in the exam time zone (YYYY-MM-DD). */
function day(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: EXAM_TIME_ZONE });
}

export interface ClosesLine { key: "quiz.closesToday" | "quiz.closesOn" | "quiz.closedOn"; date: string; time: string }

export function closesLine(iso: string | null | undefined, now: Date = new Date(), locale: string = uiLocale()): ClosesLine | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  locale = `${locale}-u-nu-latn`; // Latin digits, as the tiles above it (Exam board)
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: EXAM_TIME_ZONE });
  const date = at.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone: EXAM_TIME_ZONE });
  if (at.getTime() <= now.getTime()) return { key: "quiz.closedOn", date, time };
  return { key: day(at) === day(now) ? "quiz.closesToday" : "quiz.closesOn", date, time };
}
