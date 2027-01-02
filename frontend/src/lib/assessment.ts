import type { AssessmentAttemptResult, AssessmentLastAttempt, Question } from "@/types/api";

interface Answer {
  selectedIds: number[];
  text: string;
  recordingId?: number;
}

/** The server already holds a recording of the open sitting (made on another device, or before this browser was cleared).
 *  A submit that names no recording is graded on the newest one (speaking/services.py prepare_records). */
export function hasSavedRecording(q: Question): boolean {
  return q.question_type === "SPEAKING" && q.speaking?.latest_recording_id != null;
}

/** The questions of a new sitting without the recordings already sent in an earlier one: the exam in the cache may still
 *  name them until it is read again after the submit. */
export function withoutSent(questions: Question[], sent: readonly number[]): Question[] {
  if (sent.length === 0) return questions;
  return questions.map((q) => (q.speaking?.latest_recording_id != null && sent.includes(q.speaking.latest_recording_id)
    ? { ...q, speaking: { ...q.speaking, latest_recording_id: null, attempts_made: 0 } } : q));
}

export function isQuestionAnswered(q: Question, answer: Answer | undefined): boolean {
  if (q.question_type === "SPEAKING") return answer?.recordingId !== undefined || hasSavedRecording(q);
  if (!answer) return false;
  if (q.question_type === "SHORT_ANSWER") return answer.text.trim() !== "";
  return answer.selectedIds.length > 0;
}

/** May the exam be submitted without an answer to this question? Only a Speaking question whose recorder is paused
 *  because the student's minutes are used up: they cannot answer it, and the server applies the teacher's
 *  out-of-minutes policy. `paused` is what the open question reported (the minutes can run out during the exam). */
export function canSubmitWithout(q: Question, paused: boolean | undefined): boolean {
  return q.question_type === "SPEAKING" && (!!paused || !!q.speaking?.minutes_used_up);
}

// Grading is done ONLY by the server. After submission each question carries the
// server verdict (`result`) and, if the assessment reveals answers, `is_correct` on choices.
export function scoreQuestion(q: Question): boolean | null {
  return q.result ?? null;
}

/** The result to show after the submit. A Speaking answer may still be with the AI when the exam is submitted: once
 *  the server has the final grade of this same attempt (`last_attempt`), it replaces the submit answer's totals. */
export function finalResult(result: AssessmentAttemptResult | null, last: AssessmentLastAttempt | null | undefined): AssessmentAttemptResult | null {
  if (!result || !last || last.id !== result.id || last.review_status !== "REVIEWED" || last.total_marks === null) return result;
  return {
    ...result, review_status: "REVIEWED", score_pct: last.grade_pct,
    marks_awarded: last.marks_awarded, gradable_marks: last.total_marks, total_marks: last.total_marks,
  };
}

export function withReview(questions: Question[], result: AssessmentAttemptResult | null): Question[] {
  if (!result) return questions;
  const byId = new Map(result.review.map((r) => [r.question_id, r]));
  return questions.map((q) => {
    const r = byId.get(q.id);
    if (!r) return q;
    const correct = new Set(r.correct_choice_ids ?? []);
    return {
      ...q,
      result: r.is_correct,
      marks_awarded: r.marks_awarded,
      ...(r.image ? { image: r.image, image_alt: r.image_alt ?? q.image_alt } : {}),
      choices: q.choices.map((c) => ({ ...c, is_correct: r.correct_choice_ids ? correct.has(c.id) : undefined })),
    };
  });
}

