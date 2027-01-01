/** Staff-side content library types (mirror backend/dashboard_api/library_serializers.py). */
import { t } from "@/i18n";

export type Kind = "module" | "lecture" | "document" | "assessment";
export type QuestionType = "MCQ" | "MULTI_SELECT" | "TRUE_FALSE" | "SHORT_ANSWER" | "SPEAKING";

/** A Speaking question's setup (ai_speaking; contract SpeakingConfig). Only present on SPEAKING questions. */
export interface SpeakingConfig {
  reference_text: string;
  language: string;
  /** the language in its own name ("Français"); read only */
  language_name?: string;
  max_recording_seconds: number;
  max_attempts: number;
  criteria_points: { accuracy: number; fluency: number; completeness: number };
}

export interface LibraryBase {
  id: number;
  title: string;
  description: string;
  is_active: boolean;
  usage_count: number;
  can_edit: boolean;
  created_by_phone: string | null;
  updated_at: string;
}
export interface LibraryModule extends LibraryBase { image_url: string | null; child_count: number }
export interface LibraryLecture extends LibraryBase {
  video_source: "NONE" | "UPLOAD" | "EXTERNAL" | "VSTREAM";
  video_provider: string;
  video_url: string;
  video_file_url: string | null;
  duration: number | null;
  duration_seconds: number | null;
  metadata_status: string;
}
export interface LibraryDocument extends LibraryBase { file_url: string | null; file_size: number | null; content_type: string }
export type ResultsDetail = "IMMEDIATE" | "AFTER_DATE" | "ON_RELEASE" | "NO_ANSWERS";
export interface LibraryAssessment extends LibraryBase {
  assessment_type: "EXAM" | "QUIZ";
  time_limit: number | null;
  reveal_answers: "AFTER_SUBMIT" | "NEVER";
  /** when students see more than the grade (backend courses/results_detail.py) */
  results_detail?: ResultsDetail;
  results_detail_at?: string | null;
  results_released_at?: string | null;
  details_hidden?: boolean;
  /** null = no limit */
  max_attempts?: number | null;
  question_count: number;
  total_marks: string;
  attempt_count: number;
}
export type LibraryItem = LibraryModule | LibraryLecture | LibraryDocument | LibraryAssessment;

/** GET /dashboard/library/<kind>/<id>/usages/: one row per placement of the item (staff view: hidden ones too). */
export interface UsageRef { id: number; title: string; is_active: boolean }
export interface ItemUsage {
  placement_id: number;
  /** the course whose root holds it, or null when it sits inside a unit */
  course: UsageRef | null;
  /** the unit it sits in, or null at a course root */
  unit: UsageRef | null;
  /** the courses where it shows: the course itself, or every course reaching the unit (maybe none) */
  courses: UsageRef[];
  path: string[];
  hidden: boolean;
  hidden_by: "item" | "unit" | null;
  /** the removal endpoint's own rules (delete placement + change course / own the unit) */
  can_remove: boolean;
}
export interface ItemUsages { id: number; kind: Kind; title: string; is_active: boolean; count: number; results: ItemUsage[] }

export interface Paginated<T> { count: number; next: string | null; previous: string | null; results: T[]; page?: number; total_pages?: number }

export interface StaffTreeNode {
  placement_id: number;
  kind: Kind;
  order: number;
  item: { id: number; title: string; is_active: boolean; [k: string]: unknown };
  children: StaffTreeNode[];
}

export interface BankChoice { id?: number; text: string; is_correct: boolean; order?: number }
export interface BankQuestion {
  id: number;
  question_type: QuestionType;
  text: string;
  image_url: string | null;
  /** the photo's description for students who cannot see it */
  image_alt?: string;
  topic: number | null;
  topic_name: string | null;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  default_marks: string;
  expected_time_seconds: number | null;
  max_selections: number | null;
  is_active: boolean;
  choices: BankChoice[];
  issues: string[];
  usage_count: number;
  can_edit: boolean;
  speaking?: SpeakingConfig;
}
export interface AssessmentQuestionLink {
  id: number;
  question: number;
  question_text: string;
  question_type: QuestionType;
  default_marks: string;
  marks: string;
  order: number;
  issues: string[];
}
export interface Topic { id: number; name: string; name_ar?: string; is_active?: boolean }
export interface Audience { id?: number; education_system: number; education_system_name?: string; academic_grade: string }

export const KIND_PATH: Record<Kind, string> = {
  module: "modules", lecture: "lectures", document: "documents", assessment: "assessments",
};
export const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "MCQ", get label() { return t("questionBank.types.MCQ"); } },
  { value: "MULTI_SELECT", get label() { return t("questionBank.types.MULTI_SELECT"); } },
  { value: "TRUE_FALSE", get label() { return t("questionBank.types.TRUE_FALSE"); } },
  { value: "SHORT_ANSWER", get label() { return t("questionBank.types.SHORT_ANSWER"); } },
];
export const GRADES = [
  { value: "", get label() { return t("courseBuilder.allGrades"); } },
  { value: "1", get label() { return t("studentsV2.grade1"); } },
  { value: "2", get label() { return t("studentsV2.grade2"); } },
  { value: "3", get label() { return t("studentsV2.grade3"); } },
];
