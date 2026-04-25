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
