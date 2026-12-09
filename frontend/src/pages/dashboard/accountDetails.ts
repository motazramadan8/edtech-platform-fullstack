import type { TFunction } from 'i18next'
import type { AccountProfile } from '@/types/api'

type Detail = AccountProfile['details'][number]

/**
 * The "My account" detail labels, by the field key the server sends (backend accounts/views.py, PROFILE_FIELDS).
 * The server's own label is its model's Arabic verbose_name whatever the language, so the screen labels each known
 * key in the UI language and keeps the server's label only for a key it does not know yet. Shared by the current
 * and the redesigned account screens. The Arabic strings are the server's labels, word for word.
 */
const LABELS: Record<string, (t: TFunction) => string> = {
  age: (t) => t('account.fields.age'),
  gender: (t) => t('account.fields.gender'),
  nationality: (t) => t('account.fields.nationality'),
  governorate: (t) => t('account.fields.governorate'),
  academic_grade: (t) => t('account.fields.academicGrade'),
  education_system: (t) => t('account.fields.educationSystem'),
  school_name: (t) => t('account.fields.schoolName'),
  email: (t) => t('account.fields.email'),
  father_phone: (t) => t('account.fields.fatherPhone'),
  mother_phone: (t) => t('account.fields.motherPhone'),
  guardian_occupation: (t) => t('account.fields.guardianOccupation'),
  preferred_contact_day: (t) => t('account.fields.contactDay'),
  preferred_contact_time: (t) => t('account.fields.contactTime'),
  whatsapp_number: (t) => t('account.fields.whatsapp'),
  occupation: (t) => t('account.fields.occupation'),
  current_english_level: (t) => t('account.fields.englishLevel'),
  learning_goal: (t) => t('account.fields.learningGoal'),
}

/** The name parts: the card's heading shows the full name, so the rows leave them out. */
export const NAME_KEYS = ['first_name', 'second_name', 'third_name', 'last_name']

/** The keys the screen labels itself (the tests hold them to the server's list). */
export const LABELLED_KEYS = Object.keys(LABELS)

/** A detail row's label in the UI language; the server's label for a key the screen does not know. */
export function detailLabel(t: TFunction, d: Detail): string {
  return Object.hasOwn(LABELS, d.key) ? LABELS[d.key](t) : d.label
}
