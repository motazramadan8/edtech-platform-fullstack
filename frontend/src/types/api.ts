// ── Settings API ──────────────────────────────────────────────────────────────

export interface ChoiceItem {
  id: number
  name_ar: string
  name_en: string
  is_active: boolean
  order: number
  /** nationalities only: true for the local (Egyptian) nationality */
  is_local?: boolean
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
  /** Absent when the server keeps it in the httpOnly cookie (`refresh_in_cookie`, SEC-6). */
  refresh?: string
  refresh_in_cookie?: boolean
  /** login only: staff reset the password, the user must choose a new one first */
  must_change_password?: boolean
}

export interface CurrentUser {
  id: number
  phone_number: string
  /** student's name (lecture / exam watermark) */
  display_name?: string
  user_type: 'STUDENT' | 'PARENT' | 'ADMIN'
  student_type: 'SCHOOL' | 'IG' | 'ADULT' | null
  is_active: boolean
  date_joined: string
  is_approved: boolean | null
  /** the school student's grade as shown to them ('' when none): the v2 header's identity card */
  grade_label?: string
  /** staff reset the password: the app keeps the user on /account until they change it (AuthGuard) */
  must_change_password?: boolean
}

export interface AccountProfile {
  phone_number: string
  user_type: CurrentUser['user_type']
  student_type: CurrentUser['student_type']
  date_joined: string
  full_name: string
  is_approved: boolean | null
  details: { key: string; label: string; value: string }[]
  children: { name: string; relation: string; grade: string; school: string }[]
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
/** Mirrors backend/courses/question_types.py (single source of truth). */
export type QuestionType = 'MCQ' | 'MULTI_SELECT' | 'TRUE_FALSE' | 'SHORT_ANSWER' | 'SPEAKING'
/** Pre-2026 values that may still appear inside historical attempt snapshots. */
export type LegacyQuestionType = 'CHOICES' | 'MULTI_CHOICES' | 'REWRITE'

export interface EducationSystemRef {
  id: number
  name_ar: string
  name_en: string
}

export interface QuestionChoice {
  id: number
  text: string
  order: number
  /** Never sent by the API before submission; filled from the server review afterwards. */
  is_correct?: boolean
}

/** What a SPEAKING question carries for the student (AI Speaking Reviewer; contract wt/AI_SPEAKING_LMS_CONTRACT.md). */
export type SpeakingPolicy = 'remove_from_total' | 'zero' | 'teacher_decides'
export type GuideMark = 'short_pause' | 'long_pause' | 'link' | 'end'
export interface GuideNote { index: number; hint?: string; ipa?: string; syllables?: string[]; stress?: number }
/** Marks stand after a word, notes on one; words are numbered as in backend/speaking/rhythm.py. */
export interface PronunciationGuide {
  rhythm: { marks: { after: number; mark: GuideMark }[]; notes: GuideNote[] }
  audio_url: string | null
  audio_seconds: number | null
  /** the teacher saying single words, by the word in small letters without punctuation */
  word_audio?: Record<string, { url: string; seconds: number }>
}
/** The student's pauses against the teacher's marks (flag pronunciation_reference; backend/speaking/pauses.py).
 *  `ok`: read as marked; false: not; null: cannot be judged. */
export interface SpeakingPauses { words: string[]; marks: { after: number; mark: GuideMark; ok: boolean | null }[] }

export interface SpeakingQuestionConfig {
  reference_text: string
  /** BCP-47, default en-US: decides the direction of the reference text */
  language: string
  /** the language in its own name ("Français"); older backends omit it */
  language_name?: string
  /** 5..30, the recording cap in seconds */
  max_recording_seconds: number
  max_attempts: number
  /** points per criterion the teacher set; the per-criterion maximum, when the backend sends it */
  criteria_points?: Record<string, string | number>
  /** how the sentence is read well, when the teacher shows it before recording */
  guide?: PronunciationGuide
  /** attempts already used and the newest recording (to resume after a reload); optional until the backend lands */
  attempts_made?: number
  latest_recording_id?: number | null
  /** the student's minutes are used up: the question is paused (screen 62) */
  minutes_used_up?: boolean
  /** how the paused question counts in the exam total (settings, owner 17:38) and when the minutes renew */
  out_of_minutes_policy?: SpeakingPolicy
  resets_on?: string | null
}

export interface Question {
  id: number
  question_type: QuestionType
  text: string
  image: string | null
  /** the picture's description, "" when staff wrote none */
  image_alt?: string
  order: number
  max_selections: number | null
  marks: string
  expected_time_seconds: number | null
  choices: QuestionChoice[]
  /** SPEAKING questions only (ai_speaking feature): see services/speakingApi.ts */
  speaking?: SpeakingQuestionConfig
  /** client-side, after submission: server verdict for this question */
  result?: boolean | null
  marks_awarded?: string
}

export interface AssessmentList {
  id: number
  title: string
  description: string
  assessment_type: AssessmentType
  time_limit: number | null
  order: number
  question_count: number
  total_marks: string
  /** optional rules (courses.assessment_rules); null or absent = no rule */
  closes_at?: string | null
  max_attempts?: number | null
  pass_mark_pct?: number | null
}

export interface AssessmentAvailability {
  is_closed: boolean
  attempts_used: number | null
  attempts_left: number | null
  can_start: boolean
  blocked_reason: 'closed' | 'attempts_used_up' | null
  /** a sitting already begun is still open (the server returns it even after closes_at / with no attempts left) */
  can_resume?: boolean
}

/** The student's most recent submitted attempt in this course (null/absent: none yet). */
export interface AssessmentLastAttempt {
  id: number
  submitted_at: string
  /** percentage; the teacher's final one when reviewed */
  grade_pct: number
  marks_awarded: string
  gradable_marks: string | null
  total_marks: string | null
  review_status: 'AUTO' | 'PENDING' | 'REVIEWED'
  /** written answers still waiting for a teacher */
  pending_count: number
  /** against the pass mark; null without one */
  passed: boolean | null
}

export interface Assessment extends AssessmentList {
  description: string
  /** a timed exam: empty until its sitting runs (they come with the start answer) */
  questions: Question[]
  has_speaking?: boolean
  /** coming back to a finished exam: the last result (courses/serializers.py) */
  last_attempt?: AssessmentLastAttempt | null
  /** this student's view of the rules in this course; null without a course */
  availability?: AssessmentAvailability | null
}

export type VideoSource = 'NONE' | 'UPLOAD' | 'EXTERNAL' | 'VSTREAM'
export type VideoProvider = '' | 'YOUTUBE' | 'VIMEO' | 'OTHER'

export interface LectureVideo {
  source: VideoSource
  provider: VideoProvider
  external_id: string
  /** external URL, or a short-lived signed URL for an upload whose stream isn't ready yet; null without access */
  url: string | null
  /** per-viewer encrypted HLS master playlist (uploads, once transcoded) */
  hls?: string | null
  /** available stream heights, e.g. [360, 480, 720] */
  qualities?: number[]
  stream_status?: 'NONE' | 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED'
  /** an upload's own mark: another one is another video, a new address with the same one is only a new signature */
  version?: string
}

export interface Lecture {
  id: number
  title: string
  description: string
  thumbnail: string | null
  video: LectureVideo
  video_url: string
  video_file: string | null
  duration: number | null
  duration_seconds: number | null
  order: number
  /** the signed-in student's progress on this lecture (newer API, students only; absent for staff) */
  progress?: LectureProgressState
}

/** Watch progress and completion of one lecture (courses/progress.py progress_payload). */
export interface LectureProgressState {
  watched_seconds: number
  watched_pct: number | null
  last_position_seconds: number
  completed: boolean
  completed_at: string | null
  /** how it was completed (§24): the watching or the student's "mark as done"; absent from an older API */
  completed_by?: 'watch' | 'student' | null
  /** the student may undo it: their own mark, not a completion by watching */
  can_unmark?: boolean
}

export interface Document {
  id: number
  title: string
  description: string
  file: string | null
  file_size: number | null
  content_type: string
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
  items: TreeNode[]
}

export type TreeNodeKind = 'module' | 'lecture' | 'document' | 'assessment'

export interface TreeNode {
  placement_id: number
  kind: TreeNodeKind
  order: number
  item: { id: number; title: string; description?: string; image?: string | null } & Partial<Lecture> &
    Partial<Document> & Partial<AssessmentList>
  children: TreeNode[]
  /** exam lock (backend courses/locks.py): the exam to finish first; absent = open */
  locked?: { assessment_id: number; title: string; min_score_pct: number | null }
}

export interface CourseTree {
  course_id: number
  has_access: boolean
  items: TreeNode[]
  /** lectures the signed-in student opened in this course (newer API; absent before) */
  opened_lecture_ids?: number[]
  /** lectures the signed-in student completed: watched or marked done (newer API, §24; absent before) */
  completed_lecture_ids?: number[]
  /** quizzes / exams the signed-in student finished (a submitted attempt): their done mark in the outline (newer API; absent before) */
  completed_assessment_ids?: number[]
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
  /** Absent while the online_sales module is off for this client. */
  in_cart?: boolean
  /** when this student's access ends (null = lifetime / not enrolled) */
  access_expires_at?: string | null
  /** access ended: content closed, data kept; buying again renews at the current price */
  access_expired?: boolean
  /** the course's time limit (null = lifetime): N days from approval, or a fixed end date */
  access_limit?: { days: number | null; until: string | null } | null
  is_for_all_systems: boolean
  education_systems: EducationSystemRef[]
  english_level: number | null
  english_level_name: string | null
  order: number
  module_count: number
  top_module_count: number
  lecture_count: number
  audiences: { education_system: number; education_system_name: string; academic_grade: string }[]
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
  proof_status: 'NONE' | 'SUBMITTED' | 'REJECTED' | 'ACCEPTED'
  proof_url: string | null
  proof_uploaded_at: string | null
  proof_rejection_reason: string
  payment_reference: string
  /** where to send the money (only while unpaid) */
  payment_details: { instapay: string; wallet: string; instructions: string } | null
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
  /** lectures of the course completed: watched or marked done (newer API, §24) */
  lessons_completed?: number
  /** Both absent while the student_tracking module is off for this client. */
  visit_count?: number
  watch_time_minutes?: number
  last_accessed: string | null
}

export interface AttemptAnswerRecord {
  id: number
  text: string
  type: QuestionType | LegacyQuestionType
  marks?: string
  marks_awarded?: string
  selected_ids: number[]
  text_answer: string
  correct_ids: number[]
  is_correct: boolean | null
  choices: { id: number; text: string }[]
  /** teacher review (present on results for students / parents) */
  teacher_marks?: string | null
  auto_marks_awarded?: string | null
  feedback?: string
  /** a Speaking answer (AI speaking on): the recording and the AI's own feedback, which is not the teacher's comment */
  speaking?: {
    recording_id?: number | null; evaluation?: string; transcript?: string; reference_text?: string
    points?: Record<string, string>; max_points?: Record<string, string | number>
    word_errors?: { word: string; type?: string; index?: number; explanation?: string }[]
    pauses?: SpeakingPauses
  }
  needs_review?: boolean
  outcome?: 'correct' | 'partial' | 'wrong' | 'pending'
  /** correct answers withheld: the exam is set to never reveal them */
  answers_hidden?: boolean
}

export type ReviewStatus = 'AUTO' | 'PENDING' | 'REVIEWED'

/** One exam result as students and parents see it (backend courses.grading.family_attempt_summary). */
export interface FamilyAttempt {
  id: number
  assessment_id: number
  title: string
  type: 'QUIZ' | 'EXAM'
  course_id: number | null
  course_title: string | null
  submitted_at: string
  duration_seconds: number
  /** teacher's final grade once graded, else the automatic percentage */
  grade_pct: number
  auto_pct: number
  marks_awarded: string
  total_marks: string | null
  review_status: ReviewStatus
  /** final, and no person had a part in it (Speaking answers the AI marked) */
  graded_by_ai?: boolean
  pending_count: number
  teacher_feedback: string
  reviewed_at: string | null
  reviewed_by: string | null
  answers_hidden: boolean
  /** only the grade shows for now (the exam's answer details open on a date or when the teacher releases them) */
  details_hidden?: boolean
  /** when they open; null = when the teacher releases them */
  details_open_at?: string | null
}

export interface FamilyAttemptDetail extends FamilyAttempt {
  records: AttemptAnswerRecord[]
  summary: { marks_awarded: string; total_marks: string; pending_count: number; pct: number }
}

export interface TopicAccuracy { topic: string; questions: number; correct: number; pct: number }

export interface ResultsOverview {
  total_attempts: number
  avg_pct: number | null
  best_pct: number | null
  pending_reviews: number
  graded_by_teacher: number
  trend: { title: string; submitted_at: string; pct: number }[]
  strengths: TopicAccuracy[]
  weaknesses: TopicAccuracy[]
  mistakes: {
    attempt_id: number; assessment_title: string; question: string; topic: string | null
    student_answer: string; correct_answer: string | null; marks: string; marks_awarded: string
    outcome: string; feedback: string
  }[]
}

export interface FamilyNote {
  id: number
  body: string
  created_at: string
  category_name_ar: string | null
  category_name_en: string | null
  author_name: string | null
}

export interface AttemptReviewItem {
  question_id: number
  is_correct: boolean | null
  marks: string
  marks_awarded: string
  selected_ids: number[]
  /** null when the assessment does not reveal answers */
  correct_choice_ids: number[] | null
  /** a fresh link to the question's photo, when it has one */
  image?: string
  image_alt?: string
}

export interface AssessmentAttemptResult {
  id: number
  score: number
  total_scoreable: number
  score_pct: number
  marks_awarded: string
  gradable_marks: string
  total_marks: string
  submitted_at: string
  /** REVIEWED: the grade is final (the AI marked the Speaking answers), the marks above cover every question */
  review_status?: 'AUTO' | 'PENDING' | 'REVIEWED'
  /** Submitted after the server-side time limit + grace (accepted and graded, marked late). */
  late?: boolean
  review: AttemptReviewItem[]
  details_hidden?: boolean
  details_open_at?: string | null
}

export interface ParentAssessmentScore extends Partial<Omit<FamilyAttempt, 'marks_awarded' | 'total_marks'>> {
  id: number
  type: 'QUIZ' | 'EXAM'
  title: string
  assessment_id: number
  score: number
  total_scoreable: number
  score_pct: number
  marks_awarded?: string | null
  total_marks?: string | null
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
  /** The behaviour keys (these three, weekly_activity, activity_by_hour, most_active_hour) are absent while the
   *  student_tracking module is off for this client. */
  total_sessions?: number
  avg_session_duration_minutes?: number
  total_watch_time_minutes?: number
  lectures_watched: number
  lectures_total: number
  lectures_not_watched: number
  /** lectures completed: watched or marked done (newer API, §24) */
  lessons_completed?: number
  courses_count: number
  course_progress: ParentCourseProgress[]
  /** Absent while the exams module is off for this client. */
  assessment_scores?: ParentAssessmentScore[]
  weekly_activity?: WeeklyActivity[]
  activity_by_hour?: HourActivity[]
  most_active_hour?: number | null
  results_overview?: ResultsOverview
  teacher_notes?: FamilyNote[]
}

export interface ParentDashboardResponse {
  students: StudentAnalytics[]
}
