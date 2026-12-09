/**
 * Client-side registration validation. Mirrors the backend rules in
 * backend/students/serializers.py and backend/core/phone.py so students see a
 * precise message next to the field instead of a generic "required".
 * The backend stays the source of truth; its errors are mapped back with
 * `mapServerErrors`.
 */
import type { RegisterFormData, EducationType } from '@/types/register'
import type { ChoiceItem } from '@/types/api'
import i18n from '@/i18n'

export type FormKey = keyof RegisterFormData
export type FieldErrors = Partial<Record<FormKey, string>>
type Track = Exclude<EducationType, ''>

// ── Phones ───────────────────────────────────────────────────────────────────

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

export function toLatinDigits(value: string): string {
  return value
    .replace(/[٠-٩۰-۹]/g, (d) => {
      const i = ARABIC_DIGITS.indexOf(d)
      return String(i >= 0 ? i : PERSIAN_DIGITS.indexOf(d))
    })
    .replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10))
    .replace(/＋/g, '+')
}

/**
 * Same canonical form as backend core.phone.normalize_phone (EG): keeps digits only (drops spaces,
 * dashes and the invisible bidi marks phones add when copying a contact), then maps
 * +20 / 0020 / 20 / missing-leading-zero variants to 01XXXXXXXXX.
 */
export function normalizePhone(value: string): string {
  const digits = toLatinDigits(value ?? '').replace(/[^0-9+]/g, '')
  const plus = digits.startsWith('+')
  const raw = digits.replace(/\+/g, '')
  let local = raw
  if (local.startsWith('0020')) local = local.slice(4)
  else if (local.startsWith('20') && (plus || local.length === 12 || local.length === 13)) local = local.slice(2)
  else if (plus) return '+' + raw
  const national = local.replace(/^0+/, '')
  if (national.length === 10 && national.startsWith('1')) return '0' + national
  return local
}

const EGYPT_MOBILE_RE = /^01[0125][0-9]{8}$/

export function phoneError(value: string, label: string, required = true): string | undefined {
  if (/[A-Za-z\u0621-\u064A]/.test(value ?? '')) return i18n.t('validation.phoneDigits', { label })
  const phone = normalizePhone(value)
  if (!phone) return required ? i18n.t('validation.enter', { label }) : undefined
  if (!/^[0-9]+$/.test(phone)) return i18n.t('validation.phoneDigits', { label })
  if (!phone.startsWith('01')) return i18n.t('validation.phoneStart', { label })
  if (phone.length !== 11) return i18n.t('validation.phoneLength', { label, count: phone.length })
  if (!EGYPT_MOBILE_RE.test(phone)) return i18n.t('validation.phonePrefix', { label })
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

const DOC_KEYS: DocKey[] = ['birthCertificate', 'nationalIdCard', 'passportCopy', 'residencePermit', 'originalNationalityDoc']

export function docLabel(field: DocKey): string {
  return i18n.t(`register.docs.${field}`)
}

/**
 * School track (mirrors LOCAL_REQUIRED_DOCS / FOREIGN_REQUIRED_DOCS in the backend).
 * `isLocal === null` means no nationality chosen yet.
 */
export function requiredDocuments(track: Track, isLocal: boolean | null): DocRequirement[] {
  const doc = (field: DocKey, label = docLabel(field)) => ({ field, label })
  if (track === 'adult') return []
  if (track === 'international') {
    return [doc('birthCertificate'), doc('nationalIdCard', i18n.t('register.docs.nationalIdOrId'))]
  }
  if (isLocal === false) {
    return [doc('birthCertificate'), doc('passportCopy'), doc('residencePermit'), doc('originalNationalityDoc')]
  }
  return [doc('birthCertificate'), doc('nationalIdCard')]
}

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const MAX_IMAGE_MB = 8 // backend UPLOAD_MAX_IMAGE_MB default

export function fileError(file: File | null, label: string): string | undefined {
  if (!file) return i18n.t('validation.uploadImage', { label })
  if (file.type && !IMAGE_TYPES.includes(file.type)) {
    return i18n.t('validation.imageType', { label })
  }
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) return i18n.t('validation.imageSize', { label, mb: MAX_IMAGE_MB })
  return undefined
}

// ── Field labels & step layout ──────────────────────────────────────────────

/** Translated label of a form field (documents included). */
export function fieldLabel(field: FormKey): string {
  return (DOC_KEYS as string[]).includes(field) ? docLabel(field as DocKey) : i18n.t(`register.fields.${field}`)
}

const NAMES4: FormKey[] = ['firstName', 'secondName', 'thirdName', 'lastName']
const DOCS: FormKey[] = ['birthCertificate', 'nationalIdCard', 'passportCopy', 'residencePermit', 'originalNationalityDoc']

/** Which form fields live on which step, per track (step 1 = track picker). */
export const STEP_FIELDS: Record<Track, Record<number, FormKey[]>> = {
  general: {
    2: [...NAMES4, 'age', 'gender'],
    3: ['nationalityId', 'governorateId', 'academicGrade', 'educationSystemId', 'schoolName', 'guardianOccupation'],
    4: ['personalPhone', 'fatherPhone', 'motherPhone', 'email', 'contactDay', 'contactTimeId'],
    5: ['confirmPassword', ...DOCS, 'acceptTerms'],
  },
  international: {
    2: [...NAMES4, 'nationalityId', 'age', 'whatsapp'],
    3: ['confirmPassword', ...DOCS, 'acceptTerms'],
  },
  adult: {
    2: ['firstName', 'lastName', 'age', 'gender', 'nationalityId', 'governorateId'],
    3: ['personalPhone', 'whatsapp', 'email', 'contactDay', 'contactTimeId', 'currentEnglishLevelId', 'learningGoal', 'occupation'],
    4: ['confirmPassword', 'acceptTerms'],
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
  if (!password) return i18n.t('validation.passwordRequired')
  if (password.length < 8) return i18n.t('validation.passwordLength', { count: password.length })
  if (/^[0-9٠-٩]+$/.test(password)) return i18n.t('validation.passwordDigits')
  if (phone && normalizePhone(password) === normalizePhone(phone)) return i18n.t('validation.passwordIsPhone')
  return undefined
}

function ageError(raw: string, track: Track): string | undefined {
  const value = toLatinDigits(raw ?? '').trim()
  if (!value) return i18n.t('validation.ageRequired')
  if (!/^[0-9]+$/.test(value)) return i18n.t('validation.ageNumber')
  const age = Number(value)
  const [min, max] = track === 'adult' ? [18, 80] : [10, 30]
  if (track === 'adult' && age < 18) return i18n.t('validation.adultAge')
  if (age < min || age > max) return i18n.t('validation.ageRange', { min, max })
  return undefined
}

export interface ValidationContext {
  track: Track
  /** null when no nationality is chosen yet */
  isLocal: boolean | null
}

export function validateField(field: FormKey, form: RegisterFormData, ctx: ValidationContext): string | undefined {
  const label = fieldLabel(field)
  const value = form[field]
  const loginPhone = ctx.track === 'international' ? form.whatsapp : form.personalPhone

  switch (field) {
    case 'age':
      return ageError(form.age, ctx.track)
    case 'personalPhone':
      return phoneError(form.personalPhone, ctx.track === 'adult' ? i18n.t('auth.phone') : label)
    case 'whatsapp':
      return phoneError(form.whatsapp, label, ctx.track === 'international')
    case 'fatherPhone':
      return (
        phoneError(form.fatherPhone, label) ??
        (normalizePhone(form.fatherPhone) === normalizePhone(form.personalPhone)
          ? i18n.t('validation.fatherSameAsStudent')
          : undefined)
      )
    case 'motherPhone': {
      const err = phoneError(form.motherPhone, label)
      if (err) return err
      const mother = normalizePhone(form.motherPhone)
      if (mother === normalizePhone(form.personalPhone)) return i18n.t('validation.motherSameAsStudent')
      if (mother === normalizePhone(form.fatherPhone)) return i18n.t('validation.motherSameAsFather')
      return undefined
    }
    case 'nationalityId':
      if (!form.nationalityKind && !form.nationalityId) return i18n.t('validation.nationalityKind')
      if (!form.nationalityId) return i18n.t('validation.nationalityPick')
      return undefined
    case 'email':
      return form.email && !EMAIL_RE.test(form.email.trim()) ? i18n.t('validation.email') : undefined
    case 'confirmPassword':
      return passwordError(form.confirmPassword, loginPhone)
    case 'acceptTerms':
      return form.acceptTerms ? undefined : i18n.t('validation.acceptTerms')
    case 'birthCertificate':
    case 'nationalIdCard':
    case 'passportCopy':
    case 'residencePermit':
    case 'originalNationalityDoc': {
      const req = requiredDocuments(ctx.track, ctx.isLocal).find((d) => d.field === field)
      return req ? fileError(form[field], req.label) : undefined
    }
  }

  if (SELECT_FIELDS.has(field)) return value ? undefined : i18n.t('validation.choose', { label })
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return OPTIONAL_FIELDS.has(field) ? undefined : i18n.t('validation.enter', { label })
  const max = MAX_LENGTH[field]
  if (max && text.length > max) return i18n.t('validation.maxLength', { label, max })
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
  return i18n.t('validation.fixFields', { fields: keys.map((k) => fieldLabel(k)).join(i18n.t('common.listSeparator')) })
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
  password: 'confirmPassword', confirm_password: 'confirmPassword', accept_terms: 'acceptTerms',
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
        const label = fieldLabel(field)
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
  return { fieldErrors, step, summary: summary || i18n.t('validation.registerFailed') }
}
