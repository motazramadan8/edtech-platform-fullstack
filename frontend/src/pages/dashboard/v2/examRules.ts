/**
 * The exam start screen's closing line (Exam board: "ينتهي اليوم الساعة 8 م"), from the assessment's optional
 * closes_at (courses.assessment_rules). Nothing without a close date.
 */
import { uiLocale } from "@/lib/format";

export interface ClosesLine { key: "quiz.closesToday" | "quiz.closesOn" | "quiz.closedOn"; date: string; time: string }

export function closesLine(iso: string | null | undefined, now: Date = new Date(), locale: string = uiLocale()): ClosesLine | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  locale = `${locale}-u-nu-latn`; // Latin digits, as the tiles above it (Exam board)
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const date = at.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  if (at.getTime() <= now.getTime()) return { key: "quiz.closedOn", date, time };
  return { key: at.toDateString() === now.toDateString() ? "quiz.closesToday" : "quiz.closesOn", date, time };
}
