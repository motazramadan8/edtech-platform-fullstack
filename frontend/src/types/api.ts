// ── Settings API ──────────────────────────────────────────────────────────────

export interface ChoiceItem {
  id: number
  name_ar: string
  name_en: string
  is_active: boolean
  order: number
}

export interface ContactTimeSlot {
  id: number
  label_ar: string
  label_en: string
  is_active: boolean
  order: number
}

export interface StudentTypeOption {
  key: string   // 'school' | 'ig' | 'adult'
  value: string // Arabic label
}

export interface WeekdayOption {
  key: string   // 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'
  value: string // Arabic label
}

export interface RegistrationChoices {
  nationalities: ChoiceItem[]
  governorates: ChoiceItem[]
  education_systems: ChoiceItem[]
  contact_time_slots: ContactTimeSlot[]
  english_levels: ChoiceItem[]
  student_types: StudentTypeOption[]
  weekdays: WeekdayOption[]
}

// ── Auth API ───────────────────────────────────────────────────────────────────

export interface AuthTokens {
  access: string
  refresh: string
}

export interface CurrentUser {
  id: number
  phone_number: string
  user_type: 'STUDENT' | 'PARENT' | 'ADMIN'
  student_type: 'SCHOOL' | 'IG' | 'ADULT' | null
  is_active: boolean
  date_joined: string
  is_approved: boolean | null
}

// ── Student Registration API ───────────────────────────────────────────────────

export interface StudentRegistrationResponse {
  id: number
  is_approved: boolean
  created_at: string
  [key: string]: unknown
}

export interface ApiValidationError {
  [field: string]: string[]
}

// ── Courses API ────────────────────────────────────────────────────────────────

export type AssessmentType = 'EXAM' | 'QUIZ'
export type QuestionType = 'CHOICES' | 'REWRITE' | 'TRUE_FALSE' | 'MULTI_CHOICES'

export interface EducationSystemRef {
  id: number
  name_ar: string
  name_en: string
}

export interface QuestionChoice {
  id: number
  text: string
  is_correct: boolean
  order: number
}

export interface Question {
  id: number
  question_type: QuestionType
  text: string
  image: string | null
  order: number
  max_selections: number | null
  choices: QuestionChoice[]
}

export interface AssessmentList {
  id: number
  title: string
  assessment_type: AssessmentType
  time_limit: number | null
  order: number
  question_count: number
}

export interface Assessment extends AssessmentList {
  description: string
  questions: Question[]
}

export interface Lecture {
  id: number
  title: string
  description: string
  video_url: string
  video_file: string | null
  duration: number | null
  order: number
}

export interface Document {
  id: number
  title: string
  description: string
  file: string
  order: number
}

export interface CourseModule {
  id: number
  title: string
  description: string
  order: number
  lecture_count: number
  document_count: number
  assessment_count: number
  lectures: Lecture[]
  documents: Document[]
  assessments: AssessmentList[]
  children: CourseModule[]
}

export interface CourseModuleSummary {
  id: number
  title: string
  description: string
  order: number
  lecture_count: number
  document_count: number
  assessment_count: number
}

export interface CourseList {
  id: number
  title: string
  description: string
  thumbnail: string | null
  is_for_all_systems: boolean
  education_systems: EducationSystemRef[]
  english_level: number | null
  english_level_name: string | null
  order: number
  module_count: number
}

export interface Course extends CourseList {
  modules: CourseModuleSummary[]
  created_at: string
}

export interface PaginatedResponse<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}
