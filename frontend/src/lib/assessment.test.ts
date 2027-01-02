import { describe, expect, it } from "vitest";
import type { AssessmentAttemptResult, Question } from "@/types/api";
import { isQuestionAnswered, scoreQuestion, withReview } from "./assessment";
import { isStrongPassword } from "@/hooks/useRegisterForm";

const q = (id: number, type: Question["question_type"], choiceIds: number[] = []): Question => ({
  id, question_type: type, text: `q${id}`, image: null, order: id, max_selections: null, marks: "2.00",
  expected_time_seconds: null, choices: choiceIds.map((c) => ({ id: c, text: `c${c}`, order: c })),
});

const result = (review: AssessmentAttemptResult["review"]): AssessmentAttemptResult => ({
  id: 1, score: 1, total_scoreable: 2, score_pct: 50, marks_awarded: "2.00", gradable_marks: "4.00",
  total_marks: "5.00", submitted_at: "", review,
});

describe("assessment helpers (server is the only grader)", () => {
  it("never carries answer keys before submission", () => {
    const questions = [q(1, "MCQ", [10, 11])];
    expect(withReview(questions, null)[0].choices.every((c) => c.is_correct === undefined)).toBe(true);
    expect(scoreQuestion(questions[0])).toBeNull();
  });

  it("applies the server review after submission", () => {
    const [mcq, multi] = withReview([q(1, "MCQ", [10, 11]), q(2, "MULTI_SELECT", [20, 21, 22])], result([
      { question_id: 1, is_correct: true, marks: "2.00", marks_awarded: "2.00", selected_ids: [11], correct_choice_ids: [11] },
      { question_id: 2, is_correct: false, marks: "2.00", marks_awarded: "0.00", selected_ids: [20], correct_choice_ids: null },
    ]));
    expect(scoreQuestion(mcq)).toBe(true);
    expect(mcq.choices.find((c) => c.id === 11)?.is_correct).toBe(true);
    expect(mcq.choices.find((c) => c.id === 10)?.is_correct).toBe(false);
    expect(multi.result).toBe(false);
    expect(multi.choices.every((c) => c.is_correct === undefined)).toBe(true); // answers not revealed
    expect(multi.marks_awarded).toBe("0.00");
  });

  it("the review brings the picture's description with its link; an answer without the key keeps the one in hand", () => {
    const row = { question_id: 1, is_correct: true, marks: "2.00", marks_awarded: "2.00", selected_ids: [], correct_choice_ids: null, image: "/p?new" };
    const asked = [{ ...q(1, "MCQ"), image: "/p?old", image_alt: "A bus" }];
    expect(withReview(asked, result([{ ...row, image_alt: "A red bus" }]))[0]).toMatchObject({ image: "/p?new", image_alt: "A red bus" });
    expect(withReview(asked, result([row]))[0].image_alt).toBe("A bus");
  });

  it("detects answered questions for every canonical type", () => {
    expect(isQuestionAnswered(q(1, "SHORT_ANSWER"), { selectedIds: [], text: "  " })).toBe(false);
    expect(isQuestionAnswered(q(1, "SHORT_ANSWER"), { selectedIds: [], text: "x" })).toBe(true);
    for (const t of ["MCQ", "MULTI_SELECT", "TRUE_FALSE"] as const) {
      expect(isQuestionAnswered(q(1, t, [1]), { selectedIds: [1], text: "" })).toBe(true);
      expect(isQuestionAnswered(q(1, t, [1]), { selectedIds: [], text: "" })).toBe(false);
    }
  });
});

describe("registration password rule mirrors the backend", () => {
  it.each([["", false], ["1234", false], ["01012345678", false], ["٠١٢٣٤٥٦٧٨", false], ["abc12345", true]])(
    "%s → %s", (pw, ok) => expect(isStrongPassword(pw)).toBe(ok),
  );
});
