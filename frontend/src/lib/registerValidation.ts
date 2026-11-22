/**
 * Client-side registration validation. Mirrors the backend rules in
 * backend/students/serializers.py and backend/core/phone.py so students see a
 * precise message next to the field instead of a generic "required".
 * The backend stays the source of truth; its errors are mapped back with
 * `mapServerErrors`.
 */
import type { RegisterFormData, EducationType } from '@/types/register'
import type { ChoiceItem } from '@/types/api'

export type FormKey = keyof RegisterFormData
export type FieldErrors = Partial<Record<FormKey, string>>
type Track = Exclude<EducationType, ''>

// ── Phones ───────────────────────────────────────────────────────────────────

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

export function toLatinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (d) => {
    const i = ARABIC_DIGITS.indexOf(d)
    return String(i >= 0 ? i : PERSIAN_DIGITS.indexOf(d))
  })
}

/** Same canonical form as backend core.phone.normalize_phone (EG). */
export function normalizePhone(value: string): string {
  let phone = toLatinDigits(value ?? '').replace(/[\s\-().‎‏]/g, '').trim()
  if (phone.startsWith('+20')) phone = '0' + phone.slice(3)
  else if (phone.startsWith('0020')) phone = '0' + phone.slice(4)
  else if (phone.startsWith('20') && phone.length === 12) phone = '0' + phone.slice(2)
  return phone
}

const EGYPT_MOBILE_RE = /^01[0125][0-9]{8}$/

export function phoneError(value: string, label: string, required = true): string | undefined {
  const phone = normalizePhone(value)
  if (!phone) return required ? `يرجى إدخال ${label}` : undefined
  if (!/^[0-9]+$/.test(phone)) return `${label} يجب أن يحتوي على أرقام فقط`
  if (!phone.startsWith('01')) return `${label} يجب أن يبدأ بـ 01`
  if (phone.length !== 11) return `${label} يجب أن يتكون من 11 رقمًا (أدخلت ${phone.length})`
  if (!EGYPT_MOBILE_RE.test(phone)) return `${label} غير صحيح — يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015`
  return undefined
}

// ── Nationality → required documents ────────────────────────────────────────

/** Backend exposes `is_local`; fall back to the English name for older APIs. */
export function isLocalNationality(n: Pick<ChoiceItem, 'name_en'> & { is_local?: boolean }): boolean {
  return n.is_local ?? n.name_en === 'Egyptian'
}

/** Egyptian / non-Egyptian, from the chosen nationality or (before one is picked) the explicit choice. */
export function deriveIsLocal(
  form: Pick<RegisterFormData, 'nationalityId' | 'nationalityKind'>,
  nationalities: (ChoiceItem & { is_local?: boolean })[] = [],
): boolean | null {
  const nat = nationalities.find((n) => n.id.toString() === form.nationalityId)
  if (nat) return isLocalNationality(nat)
  if (form.nationalityKind === 'foreign') return false
  if (form.nationalityKind === 'local') return true
  return null
}

export type DocKey = 'birthCertificate' | 'nationalIdCard' | 'passportCopy' | 'residencePermit' | 'originalNationalityDoc'

export interface DocRequirement {
  field: DocKey
  label: string
}

export const DOC_LABELS: Record<DocKey, string> = {
  birthCertificate: 'شهادة الميلاد',
  nationalIdCard: 'بطاقة الرقم القومي',
  passportCopy: 'صورة جواز السفر',
  residencePermit: 'تصريح الإقامة',
  originalNationalityDoc: 'وثيقة الجنسية الأصلية',
}

/**
 * School track (mirrors LOCAL_REQUIRED_DOCS / FOREIGN_REQUIRED_DOCS in the backend).
 * `isLocal === null` means no nationality chosen yet.
 */
export function requiredDocuments(track: Track, isLocal: boolean | null): DocRequirement[] {
  const doc = (field: DocKey, label = DOC_LABELS[field]) => ({ field, label })
  if (track === 'adult') return []
  if (track === 'international') {
    return [doc('birthCertificate'), doc('nationalIdCard', 'بطاقة الرقم القومي / وثيقة هوية')]
  }
  if (isLocal === false) {
    return [doc('birthCertificate'), doc('passportCopy'), doc('residencePermit'), doc('originalNationalityDoc')]
  }
  return [doc('birthCertificate'), doc('nationalIdCard')]
}

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const MAX_IMAGE_MB = 8 // backend UPLOAD_MAX_IMAGE_MB default

export function fileError(file: File | null, label: string): string | undefined {
  if (!file) return `يرجى رفع صورة ${label}`
  if (file.type && !IMAGE_TYPES.includes(file.type)) {
    return `${label}: يجب أن يكون الملف صورة (JPG أو PNG أو WEBP)`
  }
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) return `${label}: حجم الصورة يجب ألا يزيد عن ${MAX_IMAGE_MB} ميجابايت`
  return undefined
}

// ── Field labels & step layout ──────────────────────────────────────────────

export const FIELD_LABELS: Partial<Record<FormKey, string>> = {
  firstName: 'الاسم الأول',
  secondName: 'الاسم الثاني',
  thirdName: 'الاسم الثالث',
  lastName: 'الاسم الأخير',
  age: 'السن',
  gender: 'النوع',
  nationalityId: 'الجنسية',
  governorateId: 'المحافظة',
  academicGrade: 'الصف الدراسي',
  educationSystemId: 'نظام التدريس',
  schoolName: 'اسم المدرسة',
  guardianOccupation: 'مهنة ولي الأمر',
  personalPhone: 'رقم هاتف الطالب',
  fatherPhone: 'رقم هاتف الأب',
  motherPhone: 'رقم هاتف الأم',
  email: 'البريد الإلكتروني',
  contactDay: 'يوم التواصل المفضل',
  contactTimeId: 'وقت التواصل المفضل',
  whatsapp: 'رقم واتساب',
  currentEnglishLevelId: 'مستوى اللغة الإنجليزية',
  learningGoal: 'هدف التعلم',
  occupation: 'المهنة',
  confirmPassword: 'كلمة المرور',
  ...DOC_LABELS,
}

const NAMES4: FormKey[] = ['firstName', 'secondName', 'thirdName', 'lastName']
const DOCS: FormKey[] = ['birthCertificate', 'nationalIdCard', 'passportCopy', 'residencePermit', 'originalNationalityDoc']

/** Which form fields live on which step, per track (step 1 = track picker). */
export const STEP_FIELDS: Record<Track, Record<number, FormKey[]>> = {
  general: {
    2: [...NAMES4, 'age', 'gender'],
    3: ['nationalityId', 'governorateId', 'academicGrade', 'educationSystemId', 'schoolName', 'guardianOccupation'],
    4: ['personalPhone', 'fatherPhone', 'motherPhone', 'email', 'contactDay', 'contactTimeId'],
    5: ['confirmPassword', ...DOCS],
  },
  international: {
    2: [...NAMES4, 'nationalityId', 'age', 'whatsapp'],
    3: ['confirmPassword', ...DOCS],
  },
  adult: {
    2: ['firstName', 'lastName', 'age', 'gender', 'nationalityId', 'governorateId'],
    3: ['personalPhone', 'whatsapp', 'email', 'contactDay', 'contactTimeId', 'currentEnglishLevelId', 'learningGoal', 'occupation'],
    4: ['confirmPassword'],
  },
}

// ── Step validation ─────────────────────────────────────────────────────────

const SELECT_FIELDS = new Set<FormKey>([
  'gender', 'nationalityId', 'governorateId', 'academicGrade', 'educationSystemId',
  'contactDay', 'contactTimeId', 'currentEnglishLevelId',
])
const OPTIONAL_FIELDS = new Set<FormKey>(['email', 'occupation'])
const MAX_LENGTH: Partial<Record<FormKey, number>> = {
  firstName: 50, secondName: 50, thirdName: 50, lastName: 50, schoolName: 200, guardianOccupation: 200, occupation: 200,
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function passwordError(password: string, phone: string): string | undefined {
  if (!password) return 'يرجى إدخال كلمة المرور'
  if (password.length < 8) return `كلمة المرور يجب أن تتكون من 8 أحرف على الأقل (أدخلت ${password.length})`
  if (/^[0-9٠-٩]+$/.test(password)) return 'كلمة المرور لا يمكن أن تتكون من أرقام فقط'
  if (phone && normalizePhone(password) === normalizePhone(phone)) return 'لا يمكن استخدام رقم الهاتف ككلمة مرور'
  return undefined
}

function ageError(raw: string, track: Track): string | undefined {
  const value = toLatinDigits(raw ?? '').trim()
  if (!value) return 'يرجى إدخال السن'
  if (!/^[0-9]+$/.test(value)) return 'السن يجب أن يكون رقمًا صحيحًا'
  const age = Number(value)
  const [min, max] = track === 'adult' ? [18, 80] : [10, 30]
  if (track === 'adult' && age < 18) return 'يجب أن يكون عمر المتعلم البالغ 18 سنة أو أكثر'
  if (age < min || age > max) return `السن يجب أن يكون بين ${min} و ${max} سنة`
  return undefined
}

export interface ValidationContext {
  track: Track
  /** null when no nationality is chosen yet */
  isLocal: boolean | null
}

export function validateField(field: FormKey, form: RegisterFormData, ctx: ValidationContext): string | undefined {
  const label = FIELD_LABELS[field] ?? field
  const value = form[field]
  const loginPhone = ctx.track === 'international' ? form.whatsapp : form.personalPhone

  switch (field) {
    case 'age':
      return ageError(form.age, ctx.track)
    case 'personalPhone':
      return phoneError(form.personalPhone, ctx.track === 'adult' ? 'رقم الهاتف' : label)
    case 'whatsapp':
      return phoneError(form.whatsapp, label, ctx.track === 'international')
    case 'fatherPhone':
      return (
        phoneError(form.fatherPhone, label) ??
        (normalizePhone(form.fatherPhone) === normalizePhone(form.personalPhone)
          ? 'رقم هاتف الأب لا يمكن أن يكون نفس رقم هاتف الطالب'
          : undefined)
      )
    case 'motherPhone': {
      const err = phoneError(form.motherPhone, label)
      if (err) return err
      const mother = normalizePhone(form.motherPhone)
      if (mother === normalizePhone(form.personalPhone)) return 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الطالب'
      if (mother === normalizePhone(form.fatherPhone)) return 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الأب'
      return undefined
    }
    case 'nationalityId':
      if (!form.nationalityKind && !form.nationalityId) return 'يرجى تحديد الجنسية: مصري أو غير مصري'
      if (!form.nationalityId) return 'يرجى اختيار جنسيتك من القائمة'
      return undefined
    case 'email':
      return form.email && !EMAIL_RE.test(form.email.trim()) ? 'البريد الإلكتروني غير صحيح (مثال: name@example.com)' : undefined
    case 'confirmPassword':
      return passwordError(form.confirmPassword, loginPhone)
    case 'birthCertificate':
    case 'nationalIdCard':
    case 'passportCopy':
    case 'residencePermit':
    case 'originalNationalityDoc': {
      const req = requiredDocuments(ctx.track, ctx.isLocal).find((d) => d.field === field)
      return req ? fileError(form[field], req.label) : undefined
    }
  }

  if (SELECT_FIELDS.has(field)) return value ? undefined : `يرجى اختيار ${label}`
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return OPTIONAL_FIELDS.has(field) ? undefined : `يرجى إدخال ${label}`
  const max = MAX_LENGTH[field]
  if (max && text.length > max) return `${label} يجب ألا يزيد عن ${max} حرفًا`
  return undefined
}

export function validateStep(step: number, form: RegisterFormData, ctx: ValidationContext): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of STEP_FIELDS[ctx.track][step] ?? []) {
    const err = validateField(field, form, ctx)
    if (err) errors[field] = err
  }
  return errors
}

/** One-line summary for the alert under the form. */
export function summarizeErrors(errors: FieldErrors): string {
  const keys = Object.keys(errors) as FormKey[]
  if (keys.length === 0) return ''
  if (keys.length === 1) return errors[keys[0]]!
  return `يرجى تصحيح الحقول التالية: ${keys.map((k) => FIELD_LABELS[k] ?? k).join('، ')}`
}

// ── Server errors → form fields ─────────────────────────────────────────────

const SERVER_FIELD: Record<string, FormKey> = {
  first_name: 'firstName', second_name: 'secondName', third_name: 'thirdName', last_name: 'lastName',
  age: 'age', gender: 'gender', nationality: 'nationalityId', governorate: 'governorateId',
  academic_grade: 'academicGrade', education_system: 'educationSystemId', school_name: 'schoolName',
  guardian_occupation: 'guardianOccupation', personal_phone: 'personalPhone', phone_number: 'personalPhone',
  father_phone: 'fatherPhone', mother_phone: 'motherPhone', email: 'email', whatsapp_number: 'whatsapp',
  preferred_contact_day: 'contactDay', preferred_contact_time: 'contactTimeId',
  current_english_level: 'currentEnglishLevelId', learning_goal: 'learningGoal', occupation: 'occupation',
  password: 'confirmPassword', confirm_password: 'confirmPassword',
  birth_certificate: 'birthCertificate', national_id_card: 'nationalIdCard', passport_copy: 'passportCopy',
  residence_permit: 'residencePermit', original_nationality_doc: 'originalNationalityDoc',
}

export interface MappedServerErrors {
  fieldErrors: FieldErrors
  /** earliest step holding an errored field (to navigate back to), or null */
  step: number | null
  summary: string
}

function firstMessage(value: unknown): string {
  if (Array.isArray(value)) return firstMessage(value[0])
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') return firstMessage(Object.values(value)[0])
  return ''
}

export function mapServerErrors(data: unknown, track: Track): MappedServerErrors {
  const fieldErrors: FieldErrors = {}
  const general: string[] = []
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      const msg = firstMessage(value)
      if (!msg) continue
      const field = SERVER_FIELD[key]
      if (field) {
        const label = FIELD_LABELS[field] ?? key
        // Generic DRF messages ("هذا الحقل مطلوب.") get the field name so the user knows which one.
        fieldErrors[field] ??= msg.includes(label) ? msg : `${label}: ${msg}`
      } else {
        general.push(msg)
      }
    }
  } else if (typeof data === 'string' && data.length < 300) {
    general.push(data)
  }

  let step: number | null = null
  for (const [s, fields] of Object.entries(STEP_FIELDS[track])) {
    if (fields.some((f) => fieldErrors[f])) {
      step = Number(s)
      break
    }
  }
  const summary = general[0] ?? summarizeErrors(fieldErrors) ?? ''
  return { fieldErrors, step, summary: summary || 'تعذّر إنشاء الحساب، يرجى مراجعة البيانات والمحاولة مرة أخرى' }
}
