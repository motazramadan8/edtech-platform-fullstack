import type { AssessmentAttemptResult, Question } from "@/types/api";

interface Answer {
  selectedIds: number[];
  text: string;
  recordingId?: number;
}

export function isQuestionAnswered(q: Question, answer: Answer | undefined): boolean {
  if (!answer) return false;
  if (q.question_type === "SPEAKING") return answer.recordingId !== undefined;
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
      choices: q.choices.map((c) => ({ ...c, is_correct: r.correct_choice_ids ? correct.has(c.id) : undefined })),
    };
  });
}

