/**
 * The exam start screen's closing line (Exam board: "ينتهي اليوم الساعة 8 م"), from the assessment's optional
 * closes_at (courses.assessment_rules). Nothing without a close date. Shown in the platform's time zone
 * (Africa/Cairo, like the server's TIME_ZONE) wherever the student's device is (Supervisor 22:35).
 */
import { westernDigits } from "@/lib/format";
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
  locale = westernDigits(locale); // as the tiles above it (Exam board)
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: EXAM_TIME_ZONE });
  const date = at.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone: EXAM_TIME_ZONE });
  if (at.getTime() <= now.getTime()) return { key: "quiz.closedOn", date, time };
  return { key: day(at) === day(now) ? "quiz.closesToday" : "quiz.closesOn", date, time };
}

/** The pieces of "your last result" on a start screen, from the server's `last_attempt` (courses/serializers.py). */
export function lastResultView(a: { grade_pct: number; marks_awarded: string; gradable_marks: string | null; total_marks: string | null;
  submitted_at: string; pending_count: number }, locale: string = uiLocale()) {
  // Essays still waiting for a grade: the score so far is out of the auto-graded marks. Once everything is graded
  // (reviewed by the teacher) it is out of ALL the marks, which is what the percentage is computed on.
  const pending = a.pending_count > 0;
  const total = (pending ? a.gradable_marks ?? a.total_marks : a.total_marks ?? a.gradable_marks) ?? "";
  const when = new Date(a.submitted_at);
  const date = Number.isNaN(when.getTime()) ? "" : when.toLocaleDateString(westernDigits(locale), { day: "numeric", month: "long", year: "numeric", timeZone: EXAM_TIME_ZONE });
  return { awarded: Number(a.marks_awarded), total: total === "" ? null : Number(total), pct: Math.round(a.grade_pct), date, pending: a.pending_count > 0 };
}
