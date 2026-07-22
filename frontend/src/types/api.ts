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
  description: string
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
  image: string | null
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
  image: string | null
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
  price: string
  is_free: boolean
  has_access: boolean
  is_enrolled: boolean
  in_cart: boolean
  is_for_all_systems: boolean
  education_systems: EducationSystemRef[]
  english_level: number | null
  english_level_name: string | null
  order: number
  module_count: number
  top_module_count: number
  modules_preview: { id: number; title: string }[]
  created_at: string
}

export interface Course extends CourseList {
  modules: CourseModuleSummary[]
}

// ── Payments / Cart / Orders ────────────────────────────────────────────────

export interface CartCourse {
  id: number
  title: string
  thumbnail: string | null
  price: string
  is_free: boolean
  english_level_name: string | null
  module_count: number
}

export interface CartItem {
  id: number
  course: CartCourse
  added_at: string
}

export interface Cart {
  id: number
  items: CartItem[]
  total: string
  item_count: number
  updated_at: string
}

export type OrderStatus = 'PENDING' | 'PAID' | 'CANCELLED'

export interface OrderItem {
  id: number
  course_id: number | null
  title: string
  price: string
  thumbnail: string | null
}

export interface Order {
  id: number
  reference: string
  status: OrderStatus
  status_display: string
  payment_method: string
  payment_method_display: string
  total_amount: string
  created_at: string
  paid_at: string | null
  items: OrderItem[]
}

export interface Enrollment {
  id: number
  course: CartCourse
  source: string
  created_at: string
}

export interface PaginatedResponse<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

// ── Parent Dashboard API ───────────────────────────────────────────────────────

export interface ParentStudentInfo {
  id: number
  name: string
  phone: string
  grade: string
  school: string
  governorate: string
  is_approved: boolean
}

export interface ParentCourseProgress {
  course_id: number
  title: string
  thumbnail: string | null
  lectures_watched: number
  total_lectures: number
  completion_pct: number
  visit_count: number
  watch_time_minutes: number
  last_accessed: string | null
}

export interface AttemptAnswerRecord {
  id: number
  text: string
  type: 'CHOICES' | 'REWRITE' | 'TRUE_FALSE' | 'MULTI_CHOICES'
  selected_ids: number[]
  text_answer: string
  correct_ids: number[]
  is_correct: boolean | null
  choices: { id: number; text: string }[]
}

export interface AssessmentAttemptResult {
  id: number
  score: number
  total_scoreable: number
  score_pct: number
  submitted_at: string
}

export interface ParentAssessmentScore {
  id: number
  type: 'QUIZ' | 'EXAM'
  title: string
  assessment_id: number
  score: number
  total_scoreable: number
  score_pct: number
  duration_seconds: number
  submitted_at: string
  answers: AttemptAnswerRecord[]
}

export interface WeeklyActivity {
  date: string
  day_ar: string
  sessions: number
  page_views: number
}

export interface HourActivity {
  hour: number
  event_count: number
}

export interface StudentAnalytics {
  student: ParentStudentInfo
  last_login: string | null
  total_sessions: number
  avg_session_duration_minutes: number
  total_watch_time_minutes: number
  lectures_watched: number
  lectures_total: number
  lectures_not_watched: number
  courses_count: number
  course_progress: ParentCourseProgress[]
  assessment_scores: ParentAssessmentScore[]
  weekly_activity: WeeklyActivity[]
  activity_by_hour: HourActivity[]
  most_active_hour: number | null
}

export interface ParentDashboardResponse {
  students: StudentAnalytics[]
}
