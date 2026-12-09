// 'general' = ثانوية عامة/بكالوريا/أزهري
// 'international' = IG
// 'adult' = متعلم بالغ
export type EducationType = 'general' | 'international' | 'adult' | ''

export interface RegisterFormData {
  educationType: EducationType

  // Names (general + IG)
  firstName: string
  secondName: string
  thirdName: string
  lastName: string

  // Personal
  age: string
  gender: string          // 'M' | 'F'
  nationalityKind: '' | 'local' | 'foreign'  // explicit Egyptian / non-Egyptian choice
  nationalityId: string   // FK id
  governorateId: string   // FK id

  // Academic (general only)
  academicGrade: string         // '1' | '2' | '3'
  educationSystemId: string     // FK id
  schoolName: string
  guardianOccupation: string

  // Contact
  personalPhone: string    // login phone for school students
  fatherPhone: string
  motherPhone: string
  email: string
  contactDay: string       // 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'
  contactTimeId: string    // FK id

  // IG + adult
  whatsapp: string

  // Adult learner
  currentEnglishLevelId: string  // FK id
  learningGoal: string
  occupation: string

  // Required documents (school + IG, ALL nationalities)
  birthCertificate: File | null
  nationalIdCard: File | null

  // Extra documents (non-Egyptian school only)
  residencePermit: File | null
  originalNationalityDoc: File | null
  passportCopy: File | null

  // Account
  confirmPassword: string
  /** "I agree to the terms and the privacy policy" (required; the backend records when) */
  acceptTerms: boolean
}

export type FormUpdater = <K extends keyof RegisterFormData>(
  field: K,
  value: RegisterFormData[K],
) => void

export const INITIAL_FORM: RegisterFormData = {
  educationType: '',
  firstName: '',
  secondName: '',
  thirdName: '',
  lastName: '',
  age: '',
  gender: '',
  nationalityKind: '',
  nationalityId: '',
  governorateId: '',
  academicGrade: '',
  educationSystemId: '',
  schoolName: '',
  guardianOccupation: '',
  personalPhone: '',
  fatherPhone: '',
  motherPhone: '',
  email: '',
  contactDay: '',
  contactTimeId: '',
  whatsapp: '',
  currentEnglishLevelId: '',
  learningGoal: '',
  occupation: '',
  birthCertificate: null,
  nationalIdCard: null,
  residencePermit: null,
  originalNationalityDoc: null,
  passportCopy: null,
  confirmPassword: '',
  acceptTerms: false,
}
