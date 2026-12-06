/** Labels shared by the redesigned question bank and assessment editor (staff_ui_v2). */
import { currentLanguage } from "@/i18n";
import type { BankQuestion, QuestionType } from "@/types/library";

export const TYPE_KEYS: QuestionType[] = ["MCQ", "MULTI_SELECT", "TRUE_FALSE", "SHORT_ANSWER"];
export const DIFFICULTIES: BankQuestion["difficulty"][] = ["EASY", "MEDIUM", "HARD"];

/** Topic name in the UI language (Arabic name when set), as the current question bank shows it. */
export function topicLabel(topic: { name: string; name_ar?: string }): string {
  return currentLanguage() === "ar" && topic.name_ar ? topic.name_ar : topic.name;
}
