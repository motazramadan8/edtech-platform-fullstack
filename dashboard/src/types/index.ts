export interface User {
  id: number;
  phone_number: string;
  user_type: "STUDENT" | "TEACHER" | "ADMIN";
  is_staff: boolean;
  is_superuser: boolean;
  date_joined: string;
}

export interface AuthState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
}

export interface Course {
  id: number;
  title: string;
  description: string;
  thumbnail: string | null;
  price: string;
  is_active: boolean;
  is_for_all_systems: boolean;
  education_systems: number[];
  english_level?: number | null;
  /** access time limit (both empty = lifetime): N days from approval, or a fixed end date */
  access_days?: number | null;
  access_until?: string | null;
  order: number;
  created_at: string;
  updated_at: string;
  module_count?: number;
  /** students holding a license — a course with enrollments cannot be deleted */
  enrollment_count?: number;
}

export type OrderStatus = "PENDING" | "PAID" | "CANCELLED";

export interface OrderItem {
  id: number;
  course: number | null;
  title: string;
  price: string;
}

export interface Order {
  id: number;
  reference: string;
  user: number;
  user_phone: string;
  user_name: string | null;
  /** The student's account was deleted: a waiting order can only be cancelled (the server refuses an approval). */
  user_erased?: boolean;
  status: OrderStatus;
  status_display: string;
  payment_method: string;
  payment_method_display: string;
  total_amount: string;
  created_at: string;
  paid_at: string | null;
  items: OrderItem[];
  proof_status: "NONE" | "SUBMITTED" | "REJECTED" | "ACCEPTED";
  proof_url: string | null;
  proof_is_pdf: boolean;
  proof_uploaded_at: string | null;
  payment_reference: string;
  proof_note: string;
  proof_rejection_reason: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
}

export interface CourseModule {
  id: number;
  course: number;
  parent: number | null;
  title: string;
  description: string;
  image: string | null;
  order: number;
  is_active: boolean;
  children?: CourseModule[];
  lecture_count?: number;
  document_count?: number;
  assessment_count?: number;
}

export interface Lecture {
  id: number;
  module: number;
  title: string;
  description: string;
  video_url: string;
  duration: number | null;
  order: number;
  is_active: boolean;
}

export interface Document {
  id: number;
  module: number;
  title: string;
  file: string;
  description: string;
  order: number;
  is_active: boolean;
}

export interface Assessment {
  id: number;
  module: number;
  module_title?: string;
  course_title?: string;
  title: string;
  description: string;
  assessment_type: "QUIZ" | "EXAM";
  time_limit: number | null;
  order: number;
  is_active: boolean;
  question_count?: number;
  questions?: Question[];
}

export interface Question {
  id: number;
  assessment: number;
  question_type: "MCQ" | "MULTI_SELECT" | "TRUE_FALSE" | "SHORT_ANSWER";
  text: string;
  image: string | null;
  order: number;
  max_selections: number | null;
  choices?: QuestionChoice[];
}

export interface QuestionChoice {
  id: number;
  question: number;
  text: string;
  is_correct: boolean;
  order: number;
}

export interface Student {
  id: number;
  full_name: string;
  first_name: string;
  second_name?: string;
  third_name?: string;
  last_name: string;
  age: number | null;
  gender: string;
  phone_number: string;
  personal_phone: string;
  father_phone?: string;
  mother_phone?: string;
  email: string | null;
  guardian_occupation?: string;
  academic_grade: string;
  school_name: string;
  education_system: number | null;
  education_system_name?: string;
  nationality: number | null;
  nationality_name?: string;
  governorate: number | null;
  governorate_name?: string;
  preferred_contact_day?: string;
  preferred_contact_time: number | null;
  contact_time_label?: string;
  birth_certificate: string | null;
  national_id_card: string | null;
  residence_permit: string | null;
  original_nationality_doc: string | null;
  passport_copy: string | null;
  is_approved: boolean;
  approved_at: string | null;
  created_at: string;
  user: number;
  is_active: boolean;
  is_suspended: boolean;
  suspended_at: string | null;
  suspension_reason: string;
  status: StudentStatus;
}

export type StudentStatus = "pending" | "approved" | "suspended";

export interface BehaviorEvent {
  id: number;
  user: number;
  user_name: string | null;
  user_phone: string | null;
  session_key: string;
  event_type: string;
  page: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

export interface BehaviorSession {
  id: number;
  user: number;
  session_id: string;
  started_at: string;
  ended_at: string | null;
  total_idle_seconds: number;
  page_views: number;
  user_phone?: string;
  user_name?: string | null;
}

export interface PaginatedResponse<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
  /** current page (the server clamps out-of-range requests) */
  page?: number;
  total_pages?: number;
}

/** Each group of figures is present only when the user's roles allow it (server-side). */
export interface DashboardStats {
  total_students?: number;
  pending_students?: number;
  total_courses?: number;
  active_courses?: number;
  total_sessions_today?: number;
  avg_session_duration?: number;
  pending_orders?: number;
  total_revenue?: number;
  paid_orders?: number;
}

export interface Enrollment {
  id: number;
  user: number;
  user_phone: string;
  student_name: string;
  course: number;
  course_title: string;
  source: "PURCHASE" | "FREE" | "ADMIN";
  source_display: string;
  /** the order it came from; absent while the online_sales module is OFF */
  order?: number | null;
  created_at: string;
  /** access end; null = lifetime */
  expires_at?: string | null;
  is_expired?: boolean;
}

export interface PendingStudent {
  track: "SCHOOL" | "IG" | "ADULT";
  id: number;
  name: string;
  phone: string;
  created_at: string;
}
